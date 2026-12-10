/**
 * 请求上下文测试：并发任务隔离与任务外读取
 */

import { describe, it, expect } from 'vitest';
import { runWithRequestId, getRequestId } from './request-context';

describe('request-context', () => {
  it('任务外读取为 undefined', () => {
    expect(getRequestId()).toBeUndefined();
  });

  it('上下文内读取到当前 requestId，退出后恢复 undefined', () => {
    expect(runWithRequestId('ctx-a', () => getRequestId())).toBe('ctx-a');
    expect(getRequestId()).toBeUndefined();
  });

  it('并发异步任务各自读到自己的 requestId', async () => {
    const readAfterDelay = async (delay: number) => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      return getRequestId();
    };
    const [first, second] = await Promise.all([
      runWithRequestId('first-id', () => readAfterDelay(20)),
      runWithRequestId('second-id', () => readAfterDelay(5)),
    ]);
    expect(first).toBe('first-id');
    expect(second).toBe('second-id');
    expect(getRequestId()).toBeUndefined();
  });

  it('嵌套上下文内层覆盖外层', () => {
    const inner = runWithRequestId('outer-id', () =>
      runWithRequestId('inner-id', () => getRequestId()),
    );
    expect(inner).toBe('inner-id');
  });
});
