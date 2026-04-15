// ------------------------------------------------------------
// Logica frontend in JavaScript puro.
// - Inizializza la mappa Leaflet.
// - Carica i NIL dal backend per popolare il dropdown.
// - Cerca le fontanelle per NIL inserito o selezionato.
// - Cerca le fontanelle entro 500m (coordinate o geolocalizzazione).
// - Mostra tabella statistiche NIL e choropleth dei NIL.
// ------------------------------------------------------------

const map = L.map('map').setView([45.4642, 9.19], 12);

// Uso un provider tile più stabile per evitare il 403 che può capitare
// con alcuni endpoint OpenStreetMap in locale.
const baseTileLayer = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
});

baseTileLayer.addTo(map);

const markersLayer = L.layerGroup().addTo(map);
let choroplethLayer = null;
let userMarker = null;
let searchPointMarker = null;
let searchRadiusCircle = null;

const resultSummary = document.getElementById('result-summary');
const resultList = document.getElementById('result-list');
const nilInput = document.getElementById('nil-input');
const nilSelect = document.getElementById('nil-select');
const searchForm = document.getElementById('search-form');
const loadSelectedButton = document.getElementById('load-selected-nil');
const nearbyForm = document.getElementById('nearby-form');
const latInput = document.getElementById('lat-input');
const lngInput = document.getElementById('lng-input');
const teleportPointButton = document.getElementById('teleport-point');
const toggleRadiusCircleButton = document.getElementById('toggle-radius-circle');
const locateMeButton = document.getElementById('locate-me');
const loadStatsButton = document.getElementById('load-stats');
const statsTableBody = document.querySelector('#stats-table tbody');
const showChoroplethButton = document.getElementById('show-choropleth');
const clearChoroplethButton = document.getElementById('clear-choropleth');

function syncRadiusCircle() {
    if (!searchRadiusCircle || !searchPointMarker) {
        return;
    }

    searchRadiusCircle.setLatLng(searchPointMarker.getLatLng());
}

function setRadiusButtonLabel() {
    if (!toggleRadiusCircleButton) {
        return;
    }

    toggleRadiusCircleButton.textContent = searchRadiusCircle ? 'Nascondi cerchio' : 'Mostra cerchio'; 
} 

function toggleRadiusCircle() {
    if (!searchPointMarker) {
        return;
    }

    if (searchRadiusCircle) {
        map.removeLayer(searchRadiusCircle);
        searchRadiusCircle = null;
        setRadiusButtonLabel();
        showMessage('Cerchio 500m nascosto.');
        return;
    }

    searchRadiusCircle = L.circle(searchPointMarker.getLatLng(), {
        radius: 500,
        color: '#e85d04',
        fillColor: '#e85d04',
        fillOpacity: 0.12,
        weight: 2,
    }).addTo(map);

    setRadiusButtonLabel();
    showMessage('Cerchio 500m mostrato intorno al punto di ricerca.');
}

function createSearchPointIcon() {
    return L.divIcon({
        className: 'search-point-icon',
        html: '<span class="search-point-dot" aria-hidden="true"></span>',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
    });
}

function updateSearchInputs(lat, lng) {
    latInput.value = Number(lat).toFixed(6);
    lngInput.value = Number(lng).toFixed(6);
}

function getSearchPointLatLng() {
    if (searchPointMarker) {
        const latLng = searchPointMarker.getLatLng();
        return { lat: latLng.lat, lng: latLng.lng };
    }

    const lat = Number(latInput.value);
    const lng = Number(lngInput.value);
    return { lat, lng };
}

function setSearchPoint(lat, lng, centerMap = false) {
    const latLng = [Number(lat), Number(lng)];
    if (Number.isNaN(latLng[0]) || Number.isNaN(latLng[1])) {
        return;
    }

    if (!searchPointMarker) {
        searchPointMarker = L.marker(latLng, {
            draggable: true,
            icon: createSearchPointIcon(),
            keyboard: true,
        })
            .addTo(map)
            .bindPopup('Punto di ricerca 500m');

        searchPointMarker.on('dragend', () => {
            const point = searchPointMarker.getLatLng();
            updateSearchInputs(point.lat, point.lng);
            syncRadiusCircle();
            searchPointMarker.openPopup();
        });
    } else {
        searchPointMarker.setLatLng(latLng);
        if (!map.hasLayer(searchPointMarker)) {
            searchPointMarker.addTo(map);
        }
    }

    updateSearchInputs(latLng[0], latLng[1]);
    syncRadiusCircle();

    if (centerMap) {
        map.setView(latLng, 15);
    }
}

function initSearchPointMarker() {
    const center = map.getCenter();
    setSearchPoint(center.lat, center.lng);

    map.on('click', event => {
        setSearchPoint(event.latlng.lat, event.latlng.lng);
    });
}

function cleanResults() {
    if (!map.hasLayer(markersLayer)) {
        markersLayer.addTo(map);
    }

    markersLayer.clearLayers();
    resultList.innerHTML = '';
}

function resetMapToBaseLayer() {
    map.eachLayer(layer => {
        if (layer !== baseTileLayer) {
            map.removeLayer(layer);
        }
    });

    choroplethLayer = null;
    userMarker = null;
    searchRadiusCircle = null;
    setRadiusButtonLabel();

    markersLayer.addTo(map);
    markersLayer.clearLayers();
}

function normalizeNilFeatureName(feature) {
    const properties = feature?.properties || {};
    return (
        properties.NIL_NAME
        || properties.NIL
        || properties.nil
        || ''
    );
}

function getSelectedNilFeature(features, nilName) {
    const normalizedSearch = (nilName || '').trim().toLowerCase();
    if (!normalizedSearch) {
        return null;
    }

    const exact = features.find(feature => {
        const featureName = normalizeNilFeatureName(feature).toLowerCase();
        return featureName === normalizedSearch;
    });

    if (exact) {
        return exact;
    }

    const contains = features.find(feature => {
        const featureName = normalizeNilFeatureName(feature).toLowerCase();
        return featureName.includes(normalizedSearch);
    });

    return contains || null;
}

function pointInRing(lng, lat, ring) {
    let inside = false;
    const total = ring.length;

    if (total < 3) {
        return false;
    }

    let j = total - 1;
    for (let i = 0; i < total; i += 1) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];

        const intersects = ((yi > lat) !== (yj > lat))
            && (lng < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-12) + xi);

        if (intersects) {
            inside = !inside;
        }

        j = i;
    }

    return inside;
}

function pointInPolygonGeometry(lng, lat, geometry) {
    if (!geometry || !geometry.type) {
        return false;
    }

    const coordinates = geometry.coordinates || [];

    const inPolygonRings = rings => {
        if (!rings.length) {
            return false;
        }

        if (!pointInRing(lng, lat, rings[0])) {
            return false;
        }

        for (let i = 1; i < rings.length; i += 1) {
            if (pointInRing(lng, lat, rings[i])) {
                return false;
            }
        }

        return true;
    };

    if (geometry.type === 'Polygon') {
        return inPolygonRings(coordinates);
    }

    if (geometry.type === 'MultiPolygon') {
        return coordinates.some(polygonRings => inPolygonRings(polygonRings));
    }

    return false;
}

function filterFontanelleByNilGeometry(fontanelle, geometry) {
    return fontanelle.filter(item => {
        const lat = Number(item.latitudine);
        const lng = Number(item.longitudine);

        if (Number.isNaN(lat) || Number.isNaN(lng)) {
            return false;
        }

        return pointInPolygonGeometry(lng, lat, geometry);
    });
}

function clearUserMarker() {
    if (userMarker) {
        map.removeLayer(userMarker);
        userMarker = null;
    }
}

function showMessage(message) {
    resultSummary.textContent = message;
}

function addResultItem(fontanella) {
    const item = document.createElement('li');
    const nome = fontanella.nome || 'Fontanella senza nome';
    const nil = fontanella.NIL || 'NIL non disponibile';
    const distance = fontanella.distanza_m ? ` - ${fontanella.distanza_m} m` : '';
    item.textContent = `${nome} - ${nil}${distance}`;
    resultList.appendChild(item);
}

function addMarker(fontanella) {
    const lat = Number(fontanella.latitudine);
    const lng = Number(fontanella.longitudine);

    if (Number.isNaN(lat) || Number.isNaN(lng)) {
        return;
    }

    const nome = fontanella.nome || 'Fontanella';
    const nil = fontanella.NIL || 'NIL non disponibile';
    const distance = fontanella.distanza_m ? `<br>Distanza: ${fontanella.distanza_m} m` : '';

    L.marker([lat, lng])
        .addTo(markersLayer)
        .bindPopup(`<strong>${nome}</strong><br>NIL: ${nil}${distance}`);
}

function fitMapToResults(fontanelle) {
    const validPoints = fontanelle
        .map(item => [Number(item.latitudine), Number(item.longitudine)])
        .filter(([lat, lng]) => !Number.isNaN(lat) && !Number.isNaN(lng));

    if (validPoints.length > 0) {
        map.fitBounds(validPoints, { padding: [30, 30] });
    }
}

async function fetchNils() {
    try {
        const response = await fetch('/api/nils');
        const data = await response.json();

        if (!data.success) {
            throw new Error(data.error || 'Errore nel caricamento dei NIL');
        }

        nilSelect.innerHTML = '<option value="">Seleziona un NIL</option>';
        data.nils.forEach(nil => {
            const option = document.createElement('option');
            option.value = nil;
            option.textContent = nil;
            nilSelect.appendChild(option);
        });
    } catch (error) {
        nilSelect.innerHTML = '<option value="">Impossibile caricare i NIL</option>';
        showMessage(`Errore: ${error.message}`);
    }
}

async function loadFontanelleByNil(nilName) {
    const trimmedNil = (nilName || '').trim();

    if (!trimmedNil) {
        showMessage('Inserisci o seleziona un NIL prima di cercare.');
        cleanResults();
        return;
    }

    showMessage(`Caricamento fontanelle per NIL: ${trimmedNil}...`);
    cleanResults();

    try {
        const [nilResponse, fontanelleResponse] = await Promise.all([
            fetch('/mappa/choropleth/nil'),
            fetch(`/fontanelle/nil/${encodeURIComponent(trimmedNil)}`),
        ]);

        const nilData = await nilResponse.json();
        const fontanelleData = await fontanelleResponse.json();

        if (!nilData.success) {
            throw new Error(nilData.error || 'Errore nel caricamento NIL GeoJSON');
        }

        if (!fontanelleData.success) {
            throw new Error(fontanelleData.error || 'Errore nel caricamento fontanelle');
        }

        const selectedNilFeature = getSelectedNilFeature(
            nilData.geojson?.features || [],
            trimmedNil
        );

        if (!selectedNilFeature) {
            throw new Error(`NIL non trovato nel GeoJSON: ${trimmedNil}`);
        }

        const filteredFontanelle = filterFontanelleByNilGeometry(
            fontanelleData.fontanelle || [],
            selectedNilFeature.geometry
        );

        resetMapToBaseLayer();

        choroplethLayer = L.geoJSON(selectedNilFeature, {
            style: {
                color: '#1769aa',
                weight: 2,
                fillColor: '#1769aa',
                fillOpacity: 0.2,
            }
        }).addTo(map);

        filteredFontanelle.forEach(fontanella => {
            addResultItem(fontanella);
            addMarker(fontanella);
        });

        if (choroplethLayer.getBounds().isValid()) {
            map.fitBounds(choroplethLayer.getBounds(), { padding: [20, 20] });
        }

        showMessage(
            `NIL ${trimmedNil}: ${filteredFontanelle.length} fontanelle visibili all'interno del perimetro selezionato.`
        );
    } catch (error) {
        showMessage(`Errore: ${error.message}`);
    }
}

async function loadNearbyFontanelle(lat, lng) {
    showMessage(`Caricamento fontanelle entro 500m da (${lat.toFixed(5)}, ${lng.toFixed(5)})...`);
    cleanResults();

    try {
        const response = await fetch(`/fontanelle/vicine?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}&raggio=500`);
        const data = await response.json();

        if (!data.success) {
            throw new Error(data.error || 'Errore nella ricerca per distanza');
        }

        const fontanelle = data.fontanelle || [];
        if (fontanelle.length === 0) {
            showMessage('Nessuna fontanella trovata entro 500 metri dal punto selezionato.');
            return;
        }

        showMessage(`Trovate ${fontanelle.length} fontanelle entro 500 metri.`);
        fontanelle.forEach(fontanella => {
            addResultItem(fontanella);
            addMarker(fontanella);
        });

        fitMapToResults(fontanelle);
    } catch (error) {
        showMessage(`Errore: ${error.message}`);
    }
}

async function loadStatsTable() {
    try {
        const response = await fetch('/statistiche/nil');
        const data = await response.json();

        if (!data.success) {
            throw new Error(data.error || 'Errore nel caricamento statistiche');
        }

        statsTableBody.innerHTML = '';
        data.rows.forEach(row => {
            const tr = document.createElement('tr');
            const tdNil = document.createElement('td');
            const tdCount = document.createElement('td');

            tdNil.textContent = row.NIL;
            tdCount.textContent = row.numero_fontanelle;

            tr.appendChild(tdNil);
            tr.appendChild(tdCount);
            statsTableBody.appendChild(tr);
        });
    } catch (error) {
        showMessage(`Errore statistiche: ${error.message}`);
    }
}

function getChoroplethColor(value, maxValue) {
    if (maxValue <= 0) {
        return '#cfe8ff';
    }

    // Scala da blu chiaro a blu scuro.
    const ratio = Math.min(value / maxValue, 1);
    const light = [207, 232, 255];
    const dark = [8, 70, 135];
    const mix = light.map((component, index) => Math.round(component + (dark[index] - component) * ratio));
    return `rgb(${mix[0]}, ${mix[1]}, ${mix[2]})`;
}

async function showChoropleth() {
    try {
        const response = await fetch('/mappa/choropleth/nil');
        const data = await response.json();

        if (!data.success) {
            throw new Error(data.error || 'Errore nel caricamento choropleth');
        }

        cleanResults();

        if (searchRadiusCircle) {
            map.removeLayer(searchRadiusCircle);
            searchRadiusCircle = null;
            setRadiusButtonLabel();
        }

        if (choroplethLayer) {
            map.removeLayer(choroplethLayer);
        }

        const features = data.geojson.features || [];
        const maxCount = features.reduce((max, feature) => Math.max(max, feature.properties.numero_fontanelle || 0), 0);

        choroplethLayer = L.geoJSON(data.geojson, {
            style: feature => ({
                color: '#0f4c81',
                weight: 1,
                fillOpacity: 0.65,
                fillColor: getChoroplethColor(feature.properties.numero_fontanelle || 0, maxCount),
            }),
            onEachFeature: (feature, layer) => {
                const nil = feature.properties.NIL || 'NIL';
                const count = feature.properties.numero_fontanelle || 0;
                layer.bindPopup(`<strong>${nil}</strong><br>Fontanelle: ${count}`);
            }
        }).addTo(map);

        map.fitBounds(choroplethLayer.getBounds(), { padding: [20, 20] });
        showMessage('Choropleth caricata: blu chiaro = poche fontanelle, blu scuro = molte fontanelle.');
    } catch (error) {
        showMessage(`Errore choropleth: ${error.message}`);
    }
}

function clearChoropleth() {
    if (choroplethLayer) {
        map.removeLayer(choroplethLayer);
        choroplethLayer = null;
        showMessage('Choropleth rimossa dalla mappa.');
    }
}

searchForm.addEventListener('submit', event => {
    event.preventDefault();
    loadFontanelleByNil(nilInput.value);
});

loadSelectedButton.addEventListener('click', () => {
    loadFontanelleByNil(nilSelect.value);
});

nearbyForm.addEventListener('submit', event => {
    event.preventDefault();

    const point = getSearchPointLatLng();
    const lat = Number(point.lat);
    const lng = Number(point.lng);

    if (Number.isNaN(lat) || Number.isNaN(lng)) {
        showMessage('Inserisci coordinate valide (latitudine e longitudine).');
        return;
    }

    setSearchPoint(lat, lng, true);
    clearUserMarker();
    if (!searchRadiusCircle) {
        toggleRadiusCircle();
    }
    loadNearbyFontanelle(lat, lng);
});

teleportPointButton.addEventListener('click', () => {
    const lat = Number(latInput.value);
    const lng = Number(lngInput.value);

    if (Number.isNaN(lat) || Number.isNaN(lng)) {
        showMessage('Inserisci coordinate valide prima del teletrasporto.');
        return;
    }

    setSearchPoint(lat, lng, true);
    showMessage(`Punto di ricerca spostato a (${lat.toFixed(5)}, ${lng.toFixed(5)}).`);
});

toggleRadiusCircleButton.addEventListener('click', toggleRadiusCircle);

locateMeButton.addEventListener('click', () => {
    if (!navigator.geolocation) {
        showMessage('Geolocalizzazione non supportata dal browser.');
        return;
    }

    showMessage('Richiesta posizione utente in corso...');
    navigator.geolocation.getCurrentPosition(
        position => {
            const lat = position.coords.latitude;
            const lng = position.coords.longitude;

            clearUserMarker();
            userMarker = L.marker([lat, lng]).addTo(map).bindPopup('La tua posizione').openPopup();
            setSearchPoint(lat, lng);
            updateSearchInputs(lat, lng);
            map.setView([lat, lng], 15);
            loadNearbyFontanelle(lat, lng);
        },
        error => {
            showMessage(`Errore geolocalizzazione: ${error.message}`);
        },
        { enableHighAccuracy: true, timeout: 10000 }
    );
});

loadStatsButton.addEventListener('click', loadStatsTable);
showChoroplethButton.addEventListener('click', showChoropleth);
clearChoroplethButton.addEventListener('click', clearChoropleth);

initSearchPointMarker();
setRadiusButtonLabel();
fetchNils();
loadStatsTable();
