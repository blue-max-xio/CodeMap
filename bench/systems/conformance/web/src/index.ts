import express from 'express';
import axios from 'axios';

const app = express();
const checkout = process.env.CHECKOUT_URL;

app.post('/orders', async (req, res) => {
  const response = await axios.post(`${checkout}/api/v1/orders`, req.body);
  res.json(response.data);
});

app.get('/health', (req, res) => res.send('ok'));

app.listen(3000);
