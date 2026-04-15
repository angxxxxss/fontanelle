from flask import Flask, jsonify, render_template, request
from pymongo import MongoClient
from bson.son import SON
import math
import os
import re


# ------------------------------------------------------------
# Configurazione base dell'app Flask.
# L'app serve la pagina HTML e offre API REST per il frontend.
# ------------------------------------------------------------
app = Flask(__name__)


def load_env_file(env_path=".env"):
    """Carica un file .env semplice nella variabile d'ambiente del processo."""
    if not os.path.exists(env_path):
        return

    with open(env_path, "r", encoding="utf-8") as env_file:
        for raw_line in env_file:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue

            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")

            if key:
                os.environ[key] = value


# Carica le variabili dal file .env se esiste.
load_env_file()


# ------------------------------------------------------------
# Connessione a MongoDB.
# Usa una variabile d'ambiente MONGO_URI caricata dal file .env.
# Se manca, l'app si ferma con un messaggio chiaro.
# ------------------------------------------------------------
MONGO_URI = os.getenv("MONGO_URI")
MONGO_DB_NAME = os.getenv("MONGO_DB_NAME", "dbSpaziali")
MONGO_COLLECTION_NAME = os.getenv("MONGO_COLLECTION_NAME", "vedovelle")
MONGO_NIL_COLLECTION_NAME = os.getenv("MONGO_NIL_COLLECTION_NAME", "nil")

if not MONGO_URI:
    raise RuntimeError("MONGO_URI non impostato. Crea il file .env nella root del progetto.")

client = MongoClient(MONGO_URI)
db = client[MONGO_DB_NAME]
fontanelle_collection = db[MONGO_COLLECTION_NAME]
nil_collection = db[MONGO_NIL_COLLECTION_NAME]


def normalize_nil_value(value):
    """Normalizza il nome del NIL per confronti semplici e coerenti."""
    if value is None:
        return ""
    return str(value).strip()


def document_to_dict(document):
    """Converte un documento MongoDB in un dizionario pronto per JSON."""
    properties = document.get("properties", {}) #estrae properties, se non c'è restituisce un dict vuoto per evitare errori
    geometry = document.get("geometry", {}) #estrae geometry, se non c'è restituisce un dict vuoto per evitare errori
    coordinates = geometry.get("coordinates", [None, None]) #prende le coordinate, se non ci sono restituisce [None, None] per evitare errori

    longitude = properties.get("LONG_X_4326", coordinates[0] if len(coordinates) > 0 else None) #prende LONG_X_4326, se non c'è prende la prima coordinata, se non c'è restituisce None
    latitude = properties.get("LAT_Y_4326", coordinates[1] if len(coordinates) > 1 else None)

    return {
        "id": str(document.get("_id", "")), #converte in stringa per la compatibilità con json
        "nome": f"Fontanella {properties.get('objectID', '')}".strip(), #crea un nome e lo pulisce da spazi inutili
        "NIL": properties.get("NIL", ""), 
        "latitudine": latitude,
        "longitudine": longitude,
        "municipio": properties.get("MUNICIPIO", ""),
        "cap": properties.get("CAP", ""),
    }


def get_fontanelle_by_nil(nil_name):
    """Recupera tutte le fontanelle associate a un NIL, ignorando maiuscole/minuscole."""
    normalized_nil = normalize_nil_value(nil_name) #normalizza per evitare problemi di spazi
    if not normalized_nil:
        return []

    # Uso re.escape per evitare che caratteri speciali rompano la regex.
    safe_nil = re.escape(normalized_nil)
    query = {
        "properties.NIL": {
            "$regex": safe_nil,
            "$options": "i",
        }
    }

    documents = fontanelle_collection.find(query).sort("nome", 1) #ordina per nome in ordine alfabetico
    return [document_to_dict(document) for document in documents] #converte ogni documento in un dizionario pronto per JSON


def get_all_nils():
    """Estrae la lista dei NIL disponibili nella collection."""
    pipeline = [
        {"$match": {"properties.NIL": {"$nin": [None, ""]}}}, #filtra i documenti che hanno un NIL valido (non null e non vuoto)
        {"$group": {"_id": "$properties.NIL"}},
        {"$sort": SON([("_id", 1)])}, # usa SON per tenere l'ordine e ordina gli _id dal più piccolo al più grande
    ]
    results = fontanelle_collection.aggregate(pipeline)
    return [item["_id"] for item in results] 


def haversine_distance_meters(lat1, lng1, lat2, lng2):
    """Calcola la distanza in metri tra due coordinate geografiche."""
    earth_radius = 6371000 # raggio medio della Terra in metri

    phi1 = math.radians(lat1) 
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1) 
    delta_lambda = math.radians(lng2 - lng1)

    a = (
        math.sin(delta_phi / 2) ** 2 #calcola la componente verticale della distanza
        + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2) ** 2 #calcola la componente orizzontale della distanza, tenendo conto della latitudine
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)) #calcola l'angolo centrale tra i due punti usando la formula di Haversine
    return earth_radius * c #ritorna la distanza in metri moltiplicando l'angolo centrale per il raggio della Terra


def get_fontanelle_within_radius(lat, lng, radius_meters=500):
    """Restituisce le fontanelle entro un raggio da un punto dato."""
    found = []
    #filtra i documenti che hanno coordinate valide
    cursor = fontanelle_collection.find({"properties.LAT_Y_4326": {"$ne": None}, "properties.LONG_X_4326": {"$ne": None}}) 

    for document in cursor:
        item = document_to_dict(document) 
        item_lat = item.get("latitudine")
        item_lng = item.get("longitudine")

        if item_lat is None or item_lng is None:
            continue

        #calcola la distanza tra il punto dato e la fontanella
        distance = haversine_distance_meters(lat, lng, float(item_lat), float(item_lng)) 
        if distance <= radius_meters: 
            item["distanza_m"] = round(distance, 1)
            found.append(item) 

    found.sort(key=lambda x: x.get("distanza_m", 0))
    return found


def get_nil_stats_desc():
    """Conta le fontanelle per NIL in ordine decrescente."""
    pipeline = [
        {"$match": {"properties.NIL": {"$nin": [None, ""]}}}, #$nin per escludere i documenti senza NIL valido
        {
            "$group": {
                "_id": "$properties.NIL",
                "numero_fontanelle": {"$sum": 1},
            }
        },
        {"$sort": SON([("numero_fontanelle", -1), ("_id", 1)])}, 
    ]

    rows = []
    for item in fontanelle_collection.aggregate(pipeline):
        rows.append(
            {
                "NIL": item.get("_id", ""),
                "numero_fontanelle": item.get("numero_fontanelle", 0),
            }
        )
    return rows


def point_in_ring(lng, lat, ring):
    """Verifica se un punto (lng, lat) è dentro un anello poligonale usando il metodo del ray casting."""
    
    # Variabile booleana che indica se il punto è dentro il poligono
    inside = False

    # Numero di vertici del poligono
    total = len(ring)
    
    # Se ci sono meno di 3 vertici, non è possibile avere un poligono chiuso
    if total < 3:
        return False

    # L'indice dell'ultimo vertice, utile per collegare l'ultimo vertice al primo
    j = total - 1

    # Ciclo su tutti i vertici del poligono
    for i in range(total):
        # Coordinate del vertice corrente
        xi, yi = ring[i][0], ring[i][1]
        # Coordinate del vertice precedente
        xj, yj = ring[j][0], ring[j][1]

        # Verifica se il raggio orizzontale che parte dal punto interseca il lato del poligono
        intersects = ((yi > lat) != (yj > lat)) and (
            # Calcolo dell'intersezione del raggio con il lato del poligono
            lng < (xj - xi) * (lat - yi) / ((yj - yi) if (yj - yi) != 0 else 1e-12) + xi
        )

        # Se c'è intersezione, cambiamo lo stato "inside" (principio del ray casting)
        if intersects:
            inside = not inside

        # Aggiorna l'indice del vertice precedente
        j = i

    # Ritorna True se il punto è dentro il poligono, False altrimenti
    return inside


def point_in_polygon_geometry(lng, lat, geometry):
    """Gestisce Polygon e MultiPolygon GeoJSON con buchi interni."""
    geometry_type = geometry.get("type")
    coordinates = geometry.get("coordinates", [])

    def in_polygon_rings(rings):
        if not rings:
            return False

        # Primo ring = contorno esterno. I successivi ring sono buchi.
        if not point_in_ring(lng, lat, rings[0]):
            return False

        for hole in rings[1:]:
            if point_in_ring(lng, lat, hole):
                return False
        return True

    if geometry_type == "Polygon":
        return in_polygon_rings(coordinates)

    if geometry_type == "MultiPolygon":
        for polygon_rings in coordinates:
            if in_polygon_rings(polygon_rings):
                return True
        return False

    return False


def get_nil_choropleth_geojson():
    """Costruisce choropleth NIL associando ogni vedovella al poligono NIL per coordinate."""
    nil_docs = list(nil_collection.find({"properties.NIL": {"$nin": [None, ""]}}))

    features = []
    for nil_doc in nil_docs:
        properties = nil_doc.get("properties", {})
        feature = {
            "type": "Feature",
            "geometry": nil_doc.get("geometry", {}),
            "properties": {
                "NIL": properties.get("NIL", ""),
                "numero_fontanelle": 0,
            },
        }
        features.append(feature)

    points_cursor = fontanelle_collection.find(
        {
            "properties.LAT_Y_4326": {"$ne": None},
            "properties.LONG_X_4326": {"$ne": None},
        },
        {
            "properties.LAT_Y_4326": 1,
            "properties.LONG_X_4326": 1,
            "geometry": 1,
        },
    )

    for point_doc in points_cursor:
        p = point_doc.get("properties", {})
        geometry = point_doc.get("geometry", {})
        coords = geometry.get("coordinates", [None, None])

        lng = p.get("LONG_X_4326", coords[0] if len(coords) > 0 else None)
        lat = p.get("LAT_Y_4326", coords[1] if len(coords) > 1 else None)

        if lat is None or lng is None:
            continue

        lat = float(lat)
        lng = float(lng)

        # Una vedovella appartiene al primo NIL il cui poligono contiene il punto.
        for feature in features:
            if point_in_polygon_geometry(lng, lat, feature["geometry"]):
                feature["properties"]["numero_fontanelle"] += 1
                break

    return {"type": "FeatureCollection", "features": features}


@app.route("/")
def index():
    # La pagina principale contiene mappa, input testo e dropdown.
    return render_template("index.html")


@app.route("/api/nils", methods=["GET"])
def api_nils():
    # Restituisce tutti i NIL disponibili nel database per popolare la dropdown.
    try:
        nils = get_all_nils()
        return jsonify({"success": True, "nils": nils})
    except Exception as exc:
        return jsonify({"success": False, "error": str(exc)}), 500


@app.route("/api/fontanelle/nil", methods=["GET"])
def api_fontanelle_by_nil_query():
    # Endpoint usato dalla ricerca manuale: /api/fontanelle/nil?nome_nil=...
    nil_name = request.args.get("nome_nil", "")
    try:
        fontanelle = get_fontanelle_by_nil(nil_name)
        return jsonify({"success": True, "nil": nil_name, "count": len(fontanelle), "fontanelle": fontanelle})
    except Exception as exc:
        return jsonify({"success": False, "error": str(exc)}), 500


@app.route("/fontanelle/nil/<path:nome_nil>", methods=["GET"])
def api_fontanelle_by_nil_path(nome_nil):
    # Endpoint richiesto nella traccia: usa il nome del NIL nel path.
    try:
        fontanelle = get_fontanelle_by_nil(nome_nil)
        return jsonify({"success": True, "nil": nome_nil, "count": len(fontanelle), "fontanelle": fontanelle})
    except Exception as exc:
        return jsonify({"success": False, "error": str(exc)}), 500


@app.route("/fontanelle/vicine", methods=["GET"])
def api_fontanelle_vicine():
    # Endpoint richiesto: /fontanelle/vicine?lat=...&lng=...&raggio=500
    try:
        lat = float(request.args.get("lat", ""))
        lng = float(request.args.get("lng", ""))
        radius = float(request.args.get("raggio", 500))

        results = get_fontanelle_within_radius(lat, lng, radius)
        return jsonify(
            {
                "success": True,
                "lat": lat,
                "lng": lng,
                "raggio": radius,
                "count": len(results),
                "fontanelle": results,
            }
        )
    except ValueError:
        return jsonify({"success": False, "error": "Parametri lat/lng non validi."}), 400
    except Exception as exc:
        return jsonify({"success": False, "error": str(exc)}), 500


@app.route("/statistiche/nil", methods=["GET"])
def api_statistiche_nil():
    # Restituisce la tabella NIL -> numero fontanelle (ordinata desc).
    try:
        rows = get_nil_stats_desc()
        return jsonify({"success": True, "rows": rows})
    except Exception as exc:
        return jsonify({"success": False, "error": str(exc)}), 500


@app.route("/mappa/choropleth/nil", methods=["GET"])
def api_mappa_choropleth_nil():
    # Restituisce i poligoni NIL con conteggio fontanelle per colorazione.
    try:
        geojson = get_nil_choropleth_geojson()
        return jsonify({"success": True, "geojson": geojson})
    except Exception as exc:
        return jsonify({"success": False, "error": str(exc)}), 500


if __name__ == "__main__":
    # Avvio semplice in locale. In produzione si usa un server WSGI.
    app.run(debug=True)
