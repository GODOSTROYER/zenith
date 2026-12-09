from flask import Flask, render_template, request
from redis import Redis
import os

option_a = os.getenv('OPTION_A', "Cats")
option_b = os.getenv('OPTION_B', "Dogs")

app = Flask(__name__)


def get_redis():
    return Redis(host="redis", db=0, socket_timeout=5)


if __name__ == "__main__":
    app.run(host='0.0.0.0', port=80, debug=True, threaded=True)
