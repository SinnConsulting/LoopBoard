export type StoryPanelPosition = 'right' | 'bottom';

export interface StoryPanelSizes {
  right?: number;
  bottom?: number;
}

export interface StoryPanelView {
  position: StoryPanelPosition;
  sizes: StoryPanelSizes;
}

export const STORY_PANEL_KEY = 'loopBoard.storyPanel';
export const STORY_PANEL_SIZES_KEY = 'loopboard.storyPanel.sizes';

export function sanitizePanelPosition(raw: unknown): StoryPanelPosition {
  return raw === 'bottom' ? 'bottom' : 'right';
}

export function sanitizePanelSizes(raw: unknown): StoryPanelSizes {
  const out: StoryPanelSizes = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const position of ['right', 'bottom'] as const) {
    const size = (raw as Record<string, unknown>)[position];
    if (typeof size === 'number' && Number.isFinite(size) && size > 0) out[position] = Math.round(size);
  }
  return out;
}
