'use strict';

const edge = require('./edge');
const system = require('./system');
const volc = require('./volc');

async function synthesize(engine, options) {
  if (engine === 'edge') return edge.synthesize(options);
  if (engine === 'system') return system.synthesize(options);
  if (engine === 'volc') return volc.synthesize(options);
  throw new Error('UNKNOWN_ENGINE');
}

async function listSystemVoices(force) {
  return system.listVoices(force);
}

module.exports = { synthesize, listSystemVoices };
