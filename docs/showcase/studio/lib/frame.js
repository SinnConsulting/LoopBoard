'use strict';

const LEFT = 48;
const TOP = 70;
const WIDTH = 712;

function closeUp(height) {
  return {
    viewport: { width: LEFT + WIDTH, height: TOP + height },
    crop: { x: LEFT, y: TOP, width: WIDTH, height },
    layout: { sidebar: false, panel: false, feature: '', band: { left: LEFT, width: WIDTH } },
  };
}

module.exports = { closeUp };
