import postgres from 'postgres';
import {createApp} from './app.mjs';
import {createSampler} from './sample.mjs';

const port = Number(process.env.PORT || 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid HTTP port.');
const app = createApp(createSampler(process.env.DATABASE_URL, postgres));
const server = app.listen(port, '0.0.0.0', () => console.log('Example HTTP service is listening.'));
server.requestTimeout = 8000;
server.headersTimeout = 5000;
server.keepAliveTimeout = 2000;
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  server.close();
  setTimeout(() => server.closeAllConnections(), 6500).unref();
});
