import { FUNCTIONS_REGION } from '@adventure/shared'
import { setGlobalOptions } from 'firebase-functions/v2'

// Imported first by index.ts: ES modules evaluate imports before the importing module's
// body, so this must live in its own module to run before any function is defined.
setGlobalOptions({ region: FUNCTIONS_REGION, maxInstances: 10 })
