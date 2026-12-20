import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ErrorBoundary from './ErrorPage'

afterEach(() => vi.restoreAllMocks())
describe('error page', () => {
  it('replaces a crashed view with an explanation and both ways out', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Broken = () => { throw new TypeError('backups is null') }
    let page!: ReactTestRenderer
    act(() => { page = create(createElement(ErrorBoundary, null, createElement(Broken))) })
    const text = JSON.stringify(page.toJSON())
    expect(text).toContain('界面出错了'); expect(text).toContain('TypeError: backups is null')
    expect(page.root.findAllByType('button').map(x => x.children.join(''))).toEqual(['重新打开', '导出备份'])
  })
  it('stays out of the way otherwise', () => {
    let page!: ReactTestRenderer
    act(() => { page = create(createElement(ErrorBoundary, null, createElement('p', null, 'ok'))) })
    expect(page.toJSON()).toMatchObject({ type: 'p', children: ['ok'] })
  })
})
