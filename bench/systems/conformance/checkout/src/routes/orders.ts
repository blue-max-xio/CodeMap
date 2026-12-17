import { Router } from 'express';
import axios from 'axios';
import { formatMoney } from '@acme/shared';
import { publishOrder } from '../orders/publish';

const router = Router();
const payments = process.env.PAYMENTS_URL;

router.post('/orders', async (req, res) => {
  const amount = formatMoney(req.body.total);
  await axios.post(`${payments}/charge`, { amount });
  await publishOrder({ id: req.body.id });
  res.status(201).json({ ok: true });
});

export default router;
