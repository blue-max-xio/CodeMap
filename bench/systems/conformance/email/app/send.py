from aiokafka import AIOKafkaConsumer

consumer = AIOKafkaConsumer("email.queued", bootstrap_servers="kafka:9092")

async def send_emails():
    await consumer.start()
