const express = require('express');

const app = express();
const PORT = process.env.PORT || 8080;

const API_BASE = 'https://nsrplay.space/api/v1';
const API_KEY = process.env.NSR_API_KEY;

function valid(v) {
  try {
    const u = new URL(v);
    return ['http:', 'https:'].includes(u.protocol);
  } catch {
    return false;
  }
}

async function apiGet(path, params = {}) {
  if (!API_KEY) {
    throw new Error('Falta NSR_API_KEY');
  }

  const url = new URL(API_BASE + path);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, value);
    }
  }

  const response = await fetch(url, {
    headers: {
      'X-API-Key': API_KEY
    }
  });

  const text = await response.text();

  let data;

  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      `Respuesta inválida de NSR: ${text.slice(0, 300)}`
    );
  }

  if (!response.ok || data.success === false) {
    throw new Error(
      data.error || `NSR HTTP ${response.status}`
    );
  }

  return data;
}


/* =========================
   ROOT
========================= */

app.get('/', (_, res) => {
  res.json({
    ok: true,
    service: 'roku-resolver',
    mode: 'nsrplay-api'
  });
});


/* =========================
   HEALTH
========================= */

app.get('/health', (_, res) => {
  res.json({
    ok: true,
    apiConfigured: Boolean(API_KEY)
  });
});


/* =========================
   SEARCH
   /search?q=batman
========================= */

app.get('/search', async (req, res) => {
  const q = req.query.q || req.query.s;

  if (!q) {
    return res.status(400).json({
      success: false,
      error: 'Falta q'
    });
  }

  try {
    const data = await apiGet('/content/search', {
      s: q
    });

    res.json(data);

  } catch (err) {
    console.error('SEARCH:', err.message);

    res.status(502).json({
      success: false,
      error: err.message
    });
  }
});


/* =========================
   CATALOG
   /catalog?type=movie&page=1
========================= */

app.get('/catalog', async (req, res) => {
  try {
    const data = await apiGet('/content/catalog', {
      type: req.query.type || 'movie',
      genre: req.query.genre,
      page: req.query.page || 1
    });

    res.json(data);

  } catch (err) {
    console.error('CATALOG:', err.message);

    res.status(502).json({
      success: false,
      error: err.message
    });
  }
});


/* =========================
   GENRES
========================= */

app.get('/genres', async (_, res) => {
  try {
    const data = await apiGet('/content/genres');

    res.json(data);

  } catch (err) {
    console.error('GENRES:', err.message);

    res.status(502).json({
      success: false,
      error: err.message
    });
  }
});


/* =========================
   INFO
   /info?slug=20200/the-batman&type=movie
========================= */

app.get('/info', async (req, res) => {
  const slug = req.query.slug;
  const type = req.query.type || 'movie';
  const provider = req.query.provider;

  if (!slug) {
    return res.status(400).json({
      success: false,
      error: 'Falta slug'
    });
  }

  try {
    const data = await apiGet(
      `/content/info/${encodeURIComponent(slug)}`,
      {
        type,
        provider
      }
    );

    res.json(data);

  } catch (err) {
    console.error('INFO:', err.message);

    res.status(502).json({
      success: false,
      error: err.message
    });
  }
});


/* =========================
   SERVERS
   /servers?slug=20200/the-batman&type=movie
========================= */

app.get('/servers', async (req, res) => {
  const slug = req.query.slug;
  const type = req.query.type || 'movie';
  const provider = req.query.provider;

  if (!slug) {
    return res.status(400).json({
      success: false,
      error: 'Falta slug'
    });
  }

  try {
    const data = await apiGet(
      `/content/info/${encodeURIComponent(slug)}`,
      {
        type,
        provider
      }
    );

    const info = data.data || {};

    const servers = Array.isArray(info.servers)
      ? info.servers
      : [];

    res.json({
      success: true,

      title: info.title || null,

      slug: slug,

      type: info.type || type,

      servers: servers.map((server, index) => ({
        index: index,

        name:
          server.name ||
          server.server ||
          `Servidor ${index + 1}`,

        server:
          server.server ||
          server.name ||
          `server-${index + 1}`,

        embedUrl:
          server.embedUrl || null
      }))
    });

  } catch (err) {
    console.error('SERVERS:', err.message);

    res.status(502).json({
      success: false,
      error: err.message
    });
  }
});


/* =========================
   RESOLVE SLUG
========================= */

app.get('/resolve-slug', async (req, res) => {
  const slug = req.query.slug;
  const type = req.query.type || 'movie';
  const provider = req.query.provider;

  let requestedIndex = null;

  if (
    req.query.server !== undefined &&
    req.query.server !== ''
  ) {
    requestedIndex = Number(req.query.server);

    if (!Number.isInteger(requestedIndex)) {
      return res.status(400).json({
        success: false,
        error: 'Servidor inválido'
      });
    }
  }

  if (!slug) {
    return res.status(400).json({
      success: false,
      error: 'Falta slug'
    });
  }

  try {
    const infoResponse = await apiGet(
      `/content/info/${encodeURIComponent(slug)}`,
      {
        type,
        provider
      }
    );

    const data = infoResponse.data;

    if (!data) {
      return res.status(404).json({
        success: false,
        error: 'No se encontró información del contenido'
      });
    }

    const allServers = Array.isArray(data.servers)
      ? data.servers
      : [];

    if (!allServers.length) {
      return res.status(404).json({
        success: false,
        error: 'No se encontraron servidores de reproducción'
      });
    }

    let servers = allServers;

    if (
      requestedIndex !== null &&
      requestedIndex >= 0 &&
      requestedIndex < allServers.length
    ) {
      servers = [
        allServers[requestedIndex]
      ];
    }

    for (const server of servers) {

      if (!valid(server.embedUrl)) {
        continue;
      }

      try {
        console.log(
          `Resolviendo servidor: ${
            server.name ||
            server.server ||
            'desconocido'
          }`
        );

        const resolved = await apiGet(
          '/content/resolve',
          {
            url: server.embedUrl
          }
        );

        const result = resolved.data;

        if (
          result &&
          result.playUrl
        ) {

          const originalIndex =
            allServers.indexOf(server);

          return res.json({
            success: true,

            title: data.title || null,

            year:
              data.year ||
              data.releaseYear ||
              null,

            type:
              data.type ||
              type,

            provider:
              data.provider ||
              provider ||
              null,

            server:
              server.name ||
              server.server ||
              `Servidor ${originalIndex + 1}`,

            serverIndex:
              originalIndex,

            playUrl:
              result.playUrl,

            typeUrl: 'hls'
          });
        }

      } catch (err) {

        console.log(
          `No se pudo resolver ${
            server.name ||
            server.server ||
            'servidor'
          }: ${err.message}`
        );
      }
    }

    return res.status(404).json({
      success: false,
      error:
        requestedIndex !== null
          ? 'No se pudo resolver el servidor seleccionado'
          : 'No se pudo resolver ningún servidor'
    });

  } catch (err) {

    console.error(
      'RESOLVE-SLUG:',
      err.message
    );

    return res.status(502).json({
      success: false,
      error: 'Error consultando la API',
      detail: err.message
    });
  }
});


/* =========================
   RESOLVE DIRECT
========================= */

app.get('/resolve', async (req, res) => {
  const target = req.query.url;

  if (!valid(target)) {
    return res.status(400).json({
      success: false,
      error: 'URL inválida'
    });
  }

  try {

    const result = await apiGet(
      '/content/resolve',
      {
        url: target
      }
    );

    const data = result.data;

    if (
      !data ||
      !data.playUrl
    ) {
      return res.status(404).json({
        success: false,
        error: 'La API no devolvió playUrl'
      });
    }

    res.json({
      success: true,

      embedUrl:
        data.embedUrl ||
        target,

      playUrl:
        data.playUrl,

      type: 'hls'
    });

  } catch (err) {

    console.error(
      'RESOLVE DIRECT:',
      err.message
    );

    res.status(502).json({
      success: false,
      error:
        'No se pudo resolver la fuente',

      detail:
        err.message
    });
  }
});


/* =========================
   START SERVER
========================= */

app.listen(
  PORT,
  '0.0.0.0',
  () => {
    console.log(
      `Resolver escuchando en ${PORT}`
    );
  }
);