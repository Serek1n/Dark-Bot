# Rebuilds bot/assets/models/nsfwjs-mobilenetv2.onnx.gz — the NSFWJS MobileNetV2 network bundled in the nsfwjs npm
# package, with the same weights, as an ONNX file (bot/modules/imageModWorker.js runs it ~9x faster than TensorFlow.js).
# Not needed to run the bot. Needs Node (the repo's node_modules) and, in a separate virtualenv:
#   python3 -m venv /tmp/tfenv && /tmp/tfenv/bin/pip install tensorflow-cpu tf_keras tf2onnx
#   /tmp/tfenv/bin/python scripts/nsfwjs-to-onnx.py
# Check afterwards: the answers of both on real pictures should differ by ~0.0001 at most.
import gzip, json, os, subprocess, sys, tempfile
os.environ['TF_USE_LEGACY_KERAS'] = '1'
import numpy as np
import tf_keras as keras, tensorflow as tf, tf2onnx

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'bot', 'assets', 'models', 'nsfwjs-mobilenetv2.onnx.gz')
tmp = tempfile.mkdtemp()
# the package keeps the model as JS modules: its topology and its weights (base64)
subprocess.run(['node', '-e', """
const fs = require('fs'); const d = process.argv[1];
const dir = require('path').join(process.cwd(), 'node_modules', 'nsfwjs', 'dist', 'models', 'mobilenet_v2');
const m = require(dir + '/model.min.js'); const w = require(dir + '/group1-shard1of1.min.js');
fs.writeFileSync(d + '/model.json', JSON.stringify(m)); fs.writeFileSync(d + '/weights.bin', Buffer.from(w, 'base64'));
""", tmp], cwd=ROOT, check=True)
m = json.load(open(tmp + '/model.json'))
model = keras.models.model_from_json(json.dumps(m['modelTopology']['model_config']))
raw = open(tmp + '/weights.bin', 'rb').read(); off = 0; W = {}
for w in m['weightsManifest'][0]['weights']:
    n = int(np.prod(w['shape'])) if w['shape'] else 1
    q = w.get('quantization')
    if q:  # uint8 → float32 the way TensorFlow.js does: q * scale + min
        a = np.frombuffer(raw, dtype=np.uint8, count=n, offset=off).astype(np.float32) * q['scale'] + q['min']; off += n
    else:
        a = np.frombuffer(raw, dtype=np.float32, count=n, offset=off); off += n * 4
    W[w['name']] = a.reshape(w['shape'])
assert off == len(raw), 'the weights file was not read to its end'
for layer in model.layers:
    if layer.weights:
        layer.set_weights([W[layer.name + '/' + v.name.split('/')[-1].split(':')[0]] for v in layer.weights])
onnx_path = tmp + '/model.onnx'
tf2onnx.convert.from_keras(model, input_signature=(tf.TensorSpec((None, 224, 224, 3), tf.float32, name='input'),), opset=13, output_path=onnx_path)
with open(onnx_path, 'rb') as f, open(OUT, 'wb') as g:
    g.write(gzip.compress(f.read(), 9, mtime=0))
print('written', OUT)
