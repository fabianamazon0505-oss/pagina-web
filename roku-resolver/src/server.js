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
    throw new Error('Falta la variable NSR_API_KEY');
  }

  const url = new URL(API_BASE + path);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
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
      `Respuesta inválida de la API: ${text.slice(0, 300)}`
    );
  }

  if (!response.ok || data.success === false) {
    throw new Error(
      data.error || `API HTTP ${response.status}`
    );
  }

  return data;
}

app.get('/', (_, res) => {
  res.json({
    ok: true,
    service: 'roku-resolver',
    mode: 'nsrplay-api'
  });
});

app.get('/health', (_, res) => {
  res.json({
    ok: true,
    apiConfigured: Boolean(API_KEY)
  });
});

/*
  Resolver por slug.

  Ejemplo:
  /resolve-slug?slug=20200/the-batman&type=movie
*/
app.get('/resolve-slug', async (req, res) => {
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
    const info = await apiGet(
      `/content/info/${encodeURIComponent(slug)}`,
      {
        type,
        provider
      }
    );

    const data = info.data;

    if (!data) {
      return res.status(404).json({
        success: false,
        error: 'No se encontró información del contenido'
      });
    }

    const servers = data.servers || [];

    if (!servers.length) {
      return res.status(404).json({
        success: false,
        error: 'No se encontraron servidores de reproducción'
      });
    }

    for (const server of servers) {
      if (!valid(server.embedUrl)) {
        continue;
      }

      try {
        const resolved = await apiGet('/content/resolve', {
          url: server.embedUrl
        });

        const result = resolved.data;

        if (result && result.playUrl) {
          return res.json({
            success: true,
            title: data.title,
            type: data.type,
            provider: data.provider,
            server: server.name,
            embedUrl: server.embedUrl,
            url: result.playUrl,
            playUrl: result.playUrl,
            typeUrl: 'hls'
          });
        }
      } catch (err) {
        console.log(
          `No se pudo resolver ${server.name}: ${err.message}`
        );
      }
    }

    return res.status(404).json({
      success: false,
      error: 'No se pudo resolver ningún servidor',
      servers: servers.map((s) => ({
        name: s.name,
        server: s.server
      }))
    });

  } catch (err) {
    console.error(err);

    return res.status(502).json({
      success: false,
      error: 'Error consultando la API',
      detail: err.message
    });
  }
});

/*
  Resolver directamente un embed.

  Ejemplo:
  /resolve?url=https://goodstream.uno/video/embed/...
*/
app.get('/resolve', async (req, res) => {
  const target = req.query.url;

  if (!valid(target)) {
    return res.status(400).json({
      success: false,
      error: 'URL inválida'
    });
  }

  try {
    const result = await apiGet('/content/resolve', {
      url: target
    });

    const data = result.data;

    if (!data || !data.playUrl) {
      return res.status(404).json({
        success: false,
        error: 'La API no devolvió playUrl'
      });
    }

    return res.json({
      success: true,
      embedUrl: data.embedUrl,
      url: data.playUrl,
      playUrl: data.playUrl,
      type: 'hls'
    });

  } catch (err) {
    console.error(err);

    return res.status(502).json({
      success: false,
      error: 'No se pudo resolver la fuente',
      detail: err.message
    });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Resolver escuchando en ${PORT}`);
});