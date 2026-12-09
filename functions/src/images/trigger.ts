import { onDocumentWritten } from 'firebase-functions/v2/firestore'
import { ASSET_TRIGGER_TIMEOUT_SECONDS } from '../config/limits'
import { MODEL_SECRETS } from '../gemini/resolve'
import { runAssetJob } from './job'

/**
 * Generates `adventures/{adventureId}/assets/{assetId}` (M17; before M17 the trigger watched the
 * global `assets/{assetId}`) whenever it is written with status `pending`: on creation by a turn,
 * and again when a failed/deferred asset is re-queued (retryAsset, a later request) or an edit's
 * parent becomes ready. onDocumentWritten rather than onDocumentCreated so re-queues use the same
 * path; writes made by the job itself (generating / ready / failed) return at once. Duplicate
 * deliveries are harmless (runAssetJob claims the doc in a transaction). Platform retries are off:
 * failures are recorded on the doc and retried on request instead.
 */
export const generateAsset = onDocumentWritten(
  {
    document: 'adventures/{adventureId}/assets/{assetId}',
    // M18: the owner's key or the adventure owner's own key (decided in the job, by ownerUid).
    secrets: MODEL_SECRETS,
    timeoutSeconds: ASSET_TRIGGER_TIMEOUT_SECONDS,
    memory: '1GiB',
    retry: false,
  },
  async (event) => {
    const after = event.data?.after
    if (!after?.exists || after.get('status') !== 'pending') return
    await runAssetJob(event.params.adventureId, event.params.assetId)
  },
)
