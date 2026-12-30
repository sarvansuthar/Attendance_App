import app from '../dist/vercel.js';

const port = Number(process.env.PORT);
if (process.env.NODE_ENV === 'production' || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('This helper is for local Vercel development only and requires a valid PORT.');
}
app.listen(port, '127.0.0.1', () => console.log(`Local Vercel API listening on ${port}`));
