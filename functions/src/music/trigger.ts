import { onDocumentWritten } from 'firebase-functions/v2/firestore'
import { THEME_TRIGGER_TIMEOUT_SECONDS } from '../config/limits'
import { GEMINI_SECRETS } from '../config/secrets'
import { runThemeJob } from './job'

/**
 * Generates `themes/{themeId}` whenever it is written with status `pending` (created by a turn,
 * or re-queued after a failure / lost delivery). The job's own writes return at once; duplicate
 * deliveries are harmless (claimed in a transaction). Platform retries are off: failures are
 * recorded on the doc and retried by a later request (bounded attempts).
 */
export const generateTheme = onDocumentWritten(
  { document: 'themes/{themeId}', secrets: GEMINI_SECRETS, timeoutSeconds: THEME_TRIGGER_TIMEOUT_SECONDS, memory: '512MiB', retry: false },
  async (event) => {
    const after = event.data?.after
    if (!after?.exists || after.get('status') !== 'pending') return
    await runThemeJob(event.params.themeId)
  },
)
