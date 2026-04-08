# Fontanelle di Milano

Web app Flask + MongoDB + Leaflet per gestire e visualizzare le fontanelle pubbliche di Milano.

## Struttura del progetto

- `app.py` - backend Flask, connessione MongoDB, API REST e logica query.
- `templates/index.html` - pagina con controlli, mappa e tabella statistiche.
- `static/js/main.js` - logica frontend (fetch API, marker, geolocalizzazione, choropleth).
- `static/css/style.css` - stile dell'interfaccia.
- `requirements.txt` - dipendenze Python.
- `.env` - configurazione locale del database.

## Funzionalità implementate

1. Fontanelle per NIL inserito manualmente.
2. Fontanelle per NIL selezionato da dropdown.
3. Fontanelle entro 500m da coordinate inserite.
4. Fontanelle entro 500m da posizione utente (geolocalizzazione browser).
5. Tabella NIL con numero fontanelle ordinata in modo decrescente.
6. Mappa choropleth NIL (blu chiaro = poche, blu scuro = molte).

## Avvio rapido

1. Crea/controlla il file `.env` nella root.
2. Installa dipendenze:

```bash
pip install -r requirements.txt
```

3. Avvia l'app:

```bash
python app.py
```

4. Apri `http://127.0.0.1:5000`.

## Endpoint backend

- `GET /api/nils`
- `GET /fontanelle/nil/<nome_nil>`
- `GET /api/fontanelle/nil?nome_nil=...`
- `GET /fontanelle/vicine?lat=...&lng=...&raggio=500`
- `GET /statistiche/nil`
- `GET /mappa/choropleth/nil`

## Configurazione `.env`

```env
MONGO_URI=mongodb+srv://USER:PASSWORD@cluster.mongodb.net/?retryWrites=true&w=majority
MONGO_DB_NAME=dbSpaziali
MONGO_COLLECTION_NAME=vedovelle
MONGO_NIL_COLLECTION_NAME=nil
```

Nota: `vedovelle` contiene i punti fontanelle con campi in `properties.*`, mentre `nil` contiene i poligoni dei NIL.