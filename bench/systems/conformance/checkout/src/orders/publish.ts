import { Kafka } from 'kafkajs';

const kafka = new Kafka({ brokers: ['kafka:9092'] });
const producer = kafka.producer();
export const ORDER_TOPIC = 'order.placed';

export async function publishOrder(order: { id: string }) {
  await producer.send({ topic: ORDER_TOPIC, messages: [{ value: JSON.stringify(order) }] });
}
