/**
 * 串行队列：把「读 → 改 → 写」事务排队执行。
 *
 * Store 的数据普遍是「读整个 JSON 代码块 → 修改 → 整块写回」。若两个写入
 * 并发（自动保存防抖与手动保存、快速双击等），后写会用旧数据覆盖先写，
 * 造成丢更新。把整个事务放进队列即可保证每次写入都基于最新内容。
 *
 * 注意：队列内的任务不能再调用同样入队的方法，否则会互相等待死锁；
 * 因此 Store 内部的事务一律调用不排队的私有 persist()/load()。
 * 前一个任务失败不会阻断后续任务。
 */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve()

  run<T>(job: () => Promise<T>): Promise<T> {
    // onFulfilled / onRejected 都执行同一个 job：前一个任务失败不阻塞队列
    const result = this.tail.then(job, job)
    this.tail = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }
}
