from aiokafka import AIOKafkaProducer

producer = AIOKafkaProducer(bootstrap_servers="kafka:9092")

async def notify(topic):
    await producer.send("email.queued", b"queued")
