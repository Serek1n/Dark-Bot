// A picture decoded once for all who look at it. The models of «Картинки (ИИ)» (imageMod, imageClip), the text reader
// (imageText), the banned pictures (imageBans, imageKeypoints) all take the same bytes of one picture; decoding them
// again for each (~0.1 s for a 12-megapixel photo) was most of the work besides the models. The decoded picture is
// kept for as long as its bytes are (a WeakMap on the Buffer): one message's check, then it goes with the bytes.
const memo = new WeakMap();

/** The picture of these bytes (@napi-rs/canvas Image), decoded once per Buffer. Rejects as loadImage does. */
function decode(buf) {
  if (!Buffer.isBuffer(buf)) return require('@napi-rs/canvas').loadImage(buf);
  let p = memo.get(buf);
  if (!p) {
    p = require('@napi-rs/canvas').loadImage(buf);
    memo.set(buf, p);
    p.catch(() => memo.delete(buf)); // not a picture: nothing kept
  }
  return p;
}

module.exports = { decode };
