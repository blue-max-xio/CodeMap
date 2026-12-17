from confluent_kafka import Consumer

consumer = Consumer({"group.id": "accounting", "bootstrap.servers": "kafka:9092"})
consumer.subscribe(["order.placed"])

def run():
    while True:
        msg = consumer.poll(1.0)
