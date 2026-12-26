/** Em /demo o site inteiro roda com pessoas inventadas, sem tocar no banco de verdade. */
export const BASE = typeof location !== 'undefined' && /^\/demo(\/|$)/.test(location.pathname) ? '/demo' : ''
