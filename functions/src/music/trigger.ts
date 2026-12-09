import { onDocumentWritten } from 'firebase-functions/v2/firestore'
import { THEME_TRIGGER_TIMEOUT_SECONDS } from '../config/limits'
import { GEMINI_SECRETS } from '../config/secrets'
import { runThemeJob } from './job'

/**
 * Generates `adventures/{adventureId}/themes/{themeId}` (M17; before M17 the trigger watched the
 * global `themes/{themeId}`) whenever it is written with status `pending` (created by a turn, or
 * re-queued after a failure / lost delivery). The job's own writes return at once; duplicate
 * deliveries are harmless (claimed in a transaction). Platform retries are off: failures are
 * recorded on the doc and retried by a later request (bounded attempts).
 */
export const generateTheme = onDocumentWritten(
  { document: 'adventures/{adventureId}/themes/{themeId}', secrets: GEMINI_SECRETS, timeoutSeconds: THEME_TRIGGER_TIMEOUT_SECONDS, memory: '512MiB', retry: false },
  async (event) => {
    const after = event.data?.after
    if (!after?.exists || after.get('status') !== 'pending') return
    await runThemeJob(event.params.adventureId, event.params.themeId)
  },
)
