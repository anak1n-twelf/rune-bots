// Entry for the Bloub port. Only MIT code is pulled in: src/core (flat engine) and the pure plush modules
// (catalogue, motion, slices) as of commit e712fad, before upstream's plush license change. No React.
export { BotEngine } from './src/core/engine.js'
export { SHAPES, SHAPE_BY_ID, COLORS, inkColor } from './src/core/shapes.js'
export { EXPRESSIONS, EXPRESSION_BY_ID } from './src/core/expressions.js'
export { STATES, STATE_BY_ID, POSES } from './src/core/states.js'
export { NOTIF_BLUE } from './src/core/decor.js'
export { HALF_VIEWBOX, BODY_RADIUS } from './src/core/geometry.js'
export { PLUSH_CHARACTERS, PLUSH_CHARACTER_BY_ID, GENERIC_PAD, shapeBody, BALL } from './src/plush/catalogue.js'
export {
  engineState, lookOf, enter, faceOf, failedPads, dotsToggle, dotsVisibility, thinkingDots, sleepZs,
  lidMask, restCapsule, unsquash, NO_DOTS, morphOf,
} from './src/plush/motion.js'
export { padPieces, padExtent } from './src/plush/slices.js'
