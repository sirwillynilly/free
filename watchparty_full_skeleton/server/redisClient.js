import { createClient } from 'redis';

export default function RedisClient(url) {
  const client = createClient({ url });
  client.on('error', (e) => console.error('Redis error', e));

  (async () => {
    try { await client.connect(); }
    catch (e) { console.error('Redis connect error', e); }
  })();

  return client;
}
