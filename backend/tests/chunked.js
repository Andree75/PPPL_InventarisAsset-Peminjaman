import http from 'node:http';

// Real chunked request: flushHeaders() before writing forces Transfer-Encoding instead of Content-Length.
export function chunkedPost(baseUrl, path, text, contentType = 'application/json') {
  const { port } = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const request = http.request({ port, path, method: 'POST', headers: { 'content-type': contentType } }, (response) => {
      let body = '';
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    });
    request.on('error', reject);
    request.flushHeaders();
    request.write(text);
    request.end();
  });
}