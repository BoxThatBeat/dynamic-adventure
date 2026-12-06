import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assetDoc } from '../test/assetFixtures'
import { firestoreMock } from '../test/firestoreMock'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../firebase', () => ({ db: {} }))

const { useAsset, resetAssetCache, openAssetListeners } = await import('./useAsset')

function Probe({ id, label }: { id: string | null; label: string }) {
  const view = useAsset(id)
  return (
    <p data-testid={label}>
      {view.status}
      {view.doc?.file ? ` ${view.doc.file.url}` : ''}
    </p>
  )
}

describe('useAsset', () => {
  beforeEach(() => {
    resetAssetCache()
    firestoreMock.reset()
  })

  it('shares one Firestore listener between components using the same id', () => {
    const { rerender } = render(
      <>
        <Probe id="aaa" label="one" />
        <Probe id="aaa" label="two" />
        <Probe id="bbb" label="three" />
      </>,
    )
    expect(firestoreMock.open('assets/aaa')).toBe(1)
    expect(firestoreMock.open('assets/bbb')).toBe(1)
    expect(screen.getByTestId('one')).toHaveTextContent('loading')
    act(() => firestoreMock.emit('assets/aaa', assetDoc('aaa', { status: 'pending' })))
    expect(screen.getByTestId('one')).toHaveTextContent('pending')
    expect(screen.getByTestId('two')).toHaveTextContent('pending')
    rerender(
      <>
        <Probe id="aaa" label="one" />
        <Probe id="aaa" label="two" />
        <Probe id="bbb" label="three" />
      </>,
    )
    expect(firestoreMock.module.onSnapshot).toHaveBeenCalledTimes(2) // re-renders never re-open
  })

  it('closes the listener once ready (assets are immutable) and serves later mounts from cache', () => {
    const first = render(<Probe id="aaa" label="one" />)
    act(() => firestoreMock.emit('assets/aaa', assetDoc('aaa')))
    expect(screen.getByTestId('one')).toHaveTextContent('ready https://img.test/aaa.webp')
    expect(openAssetListeners()).toBe(0)
    first.unmount()
    render(<Probe id="aaa" label="again" />)
    expect(screen.getByTestId('again')).toHaveTextContent('ready')
    expect(firestoreMock.module.onSnapshot).toHaveBeenCalledTimes(1)
  })

  it('stops listening to unfinished assets when the last user unmounts; null id = none', () => {
    const view = render(
      <>
        <Probe id="ccc" label="one" />
        <Probe id={null} label="none" />
      </>,
    )
    expect(screen.getByTestId('none')).toHaveTextContent('none')
    expect(openAssetListeners()).toBe(1)
    view.unmount()
    expect(openAssetListeners()).toBe(0)
  })
})
