// Pass parsed config.json to createGenerator. No runtime dependencies.
const encoder = new TextEncoder();
function roll(seed, field) {
  let h = 2166136261;
  for (const byte of encoder.encode('v11/' + field + '/' + seed))
    h = Math.imul(h ^ byte, 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function createGenerator(cfg) {
  function player(seed, role = 'MID') {
    if (typeof seed !== 'string' || !seed || !Object.hasOwn(cfg.buildByRole, role))
      throw new Error('Provide a nonempty seed and a valid role');
    function pick(field, weights = cfg.weights[field]) {
      const total = weights.reduce((a, b) => a + b, 0);
      if (weights.length !== cfg.options[field].length || !total ||
          !weights.every(w => Number.isSafeInteger(w) && w >= 0))
        throw new Error('Invalid weights for ' + field);
      let n = roll(seed, field) * total;
      for (let i = 0; i < weights.length; i++) if ((n -= weights[i]) < 0) return i;
    }
    const opts = cfg.options;
    const face = pick('shape'), features = pick('features'), hair = pick('style');
    const skin = pick('skin') + 1, beard = pick('beard'), natural = pick('natural') + 1;
    const dye = hair ? pick('dye') : 0, colour = dye ? 10 + dye : natural;
    const mood = pick('mood'), intensity = mood ? (25 + Math.floor(roll(seed, 'intensity') * 51)) / 100 : 0;
    const bodyPreset = opts.build[pick('build', cfg.buildByRole[role])];
    const properties = {
      'Hair style': hair, 'Skin tone': skin, 'Hair colour': colour, 'Brow colour': dye ? natural : 0,
      'Facial hair': beard, 'Beard colour': 0
    };
    const body = {};
    for (const [key, base] of Object.entries(cfg.bodies[bodyPreset])) {
      const v = Math.max(-100, Math.min(100, base + Math.floor(roll(seed,key)*(2*cfg.jitter+1))-cfg.jitter));
      properties[key] = v / 100;
      if (key !== 'Height' && v) body[cfg.pairs[key][Number(v>0)]] = Math.abs(v)/100;
    }
    const weights = {...cfg.shapeWeights[face], ...cfg.featureWeights[features]};
    if (mood) weights['Expr_' + opts.mood[mood]] = intensity;
    return {seed, role, shape: opts.shape[face], features: opts.features[features],
      hairStyle: opts.style[hair], hairColour: cfg.colours[colour-1], facialHair: opts.beard[beard],
      expression: opts.mood[mood], intensity, bodyPreset, properties, weights,
      runtimeBody: {
        rootScale: +(1+.1*properties.Height).toFixed(3),
        armLocalYDelta: +((cfg.armOffset ?? .021)*properties['Shoulder width']).toFixed(5), weights:body
      }};
  }
  function squad(seed) {
    return cfg.roles.map((role, i) => ({slot:i+1, ...player(seed+'/'+String(i+1).padStart(2,'0'), role)}));
  }
  return {player, squad};
}
