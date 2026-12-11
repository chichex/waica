import type { DirectionalAnimation } from '@waica/engine'

/**
 * Five authored facings plus three horizontal mirror fallbacks; every pose
 * a character can be asked for (walk, attack, hurt, death) degrades to its
 * idle, still facing the right way.
 */
export const ISOMETRIC_ANIMATION: DirectionalAnimation = {
  // The drawn facings, in this order, are the Puny sheets' rows from the top (prefabs.ts).
  directions: ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'],
  fallbacks: {
    w: { dir: 'e', flip: true },
    nw: { dir: 'ne', flip: true },
    sw: { dir: 'se', flip: true },
  },
  contract: {
    required: ['idle'],
    fallbacks: { walk: 'idle', attack: 'idle', hurt: 'idle', death: 'idle' },
  },
}
