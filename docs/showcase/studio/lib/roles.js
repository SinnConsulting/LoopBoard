'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('../server');

const LOOP_JSON = fs.readFileSync(path.join(ROOT, 'docs', 'examples', 'role-loops', 'LOOP.json'), 'utf8');

module.exports = { LOOP_JSON };
