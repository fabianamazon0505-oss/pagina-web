# Roku Resolver

Servicio Node.js + Playwright para páginas que tengas autorización para automatizar.

GET /health
GET /resolve?url=https://example.com/embed/...

Devuelve una fuente HLS (.m3u8) o MP4 cuando la página la expone al navegador.

No intenta saltar DRM, paywalls, autenticación ni controles de acceso.
