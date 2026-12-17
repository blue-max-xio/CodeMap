import express from 'express';
import orders from './routes/orders';

const app = express();
app.use('/api/v1', orders);
app.listen(8000);
