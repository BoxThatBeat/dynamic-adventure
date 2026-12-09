import type { ReactNode } from 'react'

/**
 * "How to create a key" (M18): a native disclosure (<details>/<summary>), closed by default.
 *
 * Written from Google's official documentation as read on 2026-12-08 (the ai.google.dev pages now
 * redirect to aistudio.google.com/docs). Re-check these before relying on the wording:
 *   https://aistudio.google.com/docs/api-key          keys, projects, key types
 *   https://aistudio.google.com/docs/billing          free vs paid tier, Set up billing, Prepay, spend cap
 *   https://aistudio.google.com/docs/pricing          prices (text and TTS double on 2027-01-01)
 *   https://aistudio.google.com/docs/rate-limits      tiers, per-project limits
 *   https://aistudio.google.com/docs/terms            18+, EEA/CH/UK paid-only, data use
 *   https://docs.cloud.google.com/billing/docs/how-to/budgets             budget alerts
 *   https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps  spend-cap budgets
 *   https://docs.cloud.google.com/docs/authentication/api-keys            deleting / restoring keys
 *   https://docs.cloud.google.com/billing/docs/how-to/modify-project      disabling billing
 * UI labels in quotes are the docs' own; where the docs give none, the text says so in plain words.
 */

export const GUIDE_READ_ON = '8 December 2026'

function A({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-amber-300 underline underline-offset-2 hover:text-amber-200">
      {children}
    </a>
  )
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-1.5">
      <h3 className="font-semibold text-slate-100">{title}</h3>
      {children}
    </li>
  )
}

const ul = 'ml-5 flex list-disc flex-col gap-1'
const label = (text: string) => <strong className="text-slate-100">“{text}”</strong>

export function KeyGuide() {
  return (
    <details className="group w-full rounded-xl border border-slate-700 bg-slate-900/60 text-left" data-testid="key-guide">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-2 font-semibold text-slate-100 hover:bg-slate-800/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 [&::-webkit-details-marker]:hidden">
        How to create a key
        <span aria-hidden="true" className="text-slate-400 transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="flex flex-col gap-4 px-4 pt-1 pb-4 text-sm leading-relaxed text-slate-300">
        <p>
          You need a Google account, and you must be <strong className="text-slate-100">18 or older</strong>: Google’s Gemini API terms require it. Pictures and music
          only work once billing is turned on for the key (step 2); without it the story still plays, in text and voice only.
        </p>
        <ol className="ml-5 flex list-decimal flex-col gap-4 marker:font-semibold marker:text-amber-300">
          <Step title="Create the key in Google AI Studio">
            <ul className={ul}>
              <li>
                Open the API keys page of Google AI Studio, <A href="https://aistudio.google.com/api-keys">aistudio.google.com/api-keys</A>, sign in with your Google
                account and accept the terms.
              </li>
              <li>
                If you are new to AI Studio, it makes a project called {label('Default Gemini Project')} and a key for you: you can simply copy that key.
              </li>
              <li>
                Otherwise click {label('Create API key')}. A dialog walks you through picking (or creating) the Google Cloud project the key belongs to.
              </li>
              <li>
                Already use Google Cloud? Your projects don’t show up on their own: in AI Studio open {label('Projects')}, choose {label('Import projects')}, pick the
                project and {label('Import')}, then create the key on the API keys page.
              </li>
              <li>
                Copy the key. Keys made since May 2026 are “auth keys”, reported to start with <code className="text-slate-100">AQ.</code>; older keys start with{' '}
                <code className="text-slate-100">AIza</code>. Treat it like a password: anyone who has it can spend on your account.
              </li>
            </ul>
          </Step>
          <Step title="Know which project it is in">
            <p>
              Every key belongs to one Google Cloud project. The project is what gets billed and what has the usage limits (they apply per project, not per key),
              so the next two steps are done for that project. AI Studio’s Projects page (<A href="https://aistudio.google.com/projects">aistudio.google.com/projects</A>)
              lists your projects and their keys.
            </p>
          </Step>
          <Step title="Turn on billing, so pictures and music work">
            <ul className={ul}>
              <li>
                New projects start on the free tier. It covers the story text and voices (with low daily limits), but Google’s picture and music models are not
                available on it, so the game would have no pictures or themes.
              </li>
              <li>
                On the API keys page or the Projects page, find your project and click {label('Set up billing')} in the {label('Billing Tier')} column.
              </li>
              <li>
                Choose your country, accept the terms and add your contact details and a payment method (or pick a billing account you already have, or{' '}
                {label('Add new billing account')}).
              </li>
              <li>
                Most new accounts are put on <strong className="text-slate-100">Prepay</strong>: you buy credit first, at least $5. When the credit runs out, every key
                in the project simply stops working until you buy more, which also keeps spending in check. Some accounts get monthly billing (Postpay)
                instead. The upgrade usually takes about ten minutes.
              </li>
              <li>Google’s $300 welcome credit and free-trial credit can’t be used for the Gemini API (accounts opened after 2 March 2026).</li>
              <li>
                With billing on, Google does not use your prompts and responses to improve its products. On the free tier it may, and people at Google may read
                them.
              </li>
              <li>If you live in the EEA, Switzerland or the UK, Google’s terms allow only the paid service for apps like this one: turn billing on.</li>
            </ul>
          </Step>
          <Step title="Set a spending limit or alert">
            <ul className={ul}>
              <li>
                In AI Studio, the Spend page (<A href="https://aistudio.google.com/spend">aistudio.google.com/spend</A>) has a {label('Monthly spend cap')}: choose{' '}
                {label('Edit spend cap')}. Google marks it experimental, and usage can run about ten minutes past it.
              </li>
              <li>
                In the Google Cloud console, open {label('Billing')}, then {label('Budgets & alerts')}, then {label('Create budget')}: give it a name, limit the scope to
                your project, set a target amount and keep the alert thresholds (50 %, 90 % and 100 % by default), then {label('Finish')}. Google emails you at each
                threshold. An alerts-only budget <strong className="text-slate-100">does not stop spending</strong>; to pause the Gemini API when the amount is reached,
                pick {label('Spend cap enforcement')} instead of alerts only.
              </li>
            </ul>
          </Step>
          <Step title="What it costs, roughly">
            <ul className={ul}>
              <li>A picture costs about $0.034. A long adventure draws about 80 of them, about $2.75; a heavy one about 105, about $3.60.</li>
              <li>
                The story text, spoken lines (a fraction of a cent each) and character themes ($0.04 each, at most 8 per adventure) come on top. Google’s pricing
                page doubles the price of the story and voice models from 1 January 2027.
              </li>
              <li>
                These are our estimates from Google’s list prices, not a quote; your Google bill is what counts. The game’s daily limits (for example 100 new
                pictures a day) still apply.
              </li>
            </ul>
          </Step>
          <Step title="Paste it above">
            <p>
              The game asks Google whether the key works with a free call that only lists the available models, then stores it encrypted. You can replace or
              remove it at any time in Settings, under “Your Gemini key”.
            </p>
          </Step>
          <Step title="Deleting the key afterwards">
            <ul className={ul}>
              <li>First remove it from the game: Settings, “Your Gemini key”, Remove. That deletes our encrypted copy.</li>
              <li>
                Then delete it at Google: in the Google Cloud console, open the Credentials page (<A href="https://console.cloud.google.com/apis/credentials">
                  console.cloud.google.com/apis/credentials
                </A>
                ) for the key’s project and delete the key. Google lets you restore a deleted key for 30 days.
              </li>
              <li>
                To stop all charges, turn billing off for the project: in the Cloud console {label('Billing')}, {label('My projects')}, the project’s{' '}
                {label('Actions')} menu, {label('Disable billing')}. The project goes back to the free tier.
              </li>
            </ul>
          </Step>
        </ol>
        <p className="text-xs text-slate-400">
          Based on Google’s documentation as read on {GUIDE_READ_ON}: <A href="https://aistudio.google.com/docs/api-key">API keys</A>,{' '}
          <A href="https://aistudio.google.com/docs/billing">billing</A>, <A href="https://aistudio.google.com/docs/pricing">pricing</A>,{' '}
          <A href="https://docs.cloud.google.com/billing/docs/how-to/budgets">budgets</A>, <A href="https://aistudio.google.com/docs/terms">Gemini API terms</A>. Google
          changes these pages from time to time; where they differ, they are right.
        </p>
      </div>
    </details>
  )
}
