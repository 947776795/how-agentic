# Python 并发学习笔记（写给前端开发）

> 来源：阅读 `code/chapter02/travel_assistant/` 时的一问一答整理。
> 讲解思路：先用 JavaScript 里熟悉的概念类比，再说明 Python 的不同之处。

## 目录

1. [项目中的并发结构](#1-项目中的并发结构)
2. [线程与进程](#2-线程与进程)
3. [并发怎么做](#3-并发怎么做)
4. [事件循环](#4-事件循环)
5. [asyncio 与 JavaScript 的对应关系](#5-asyncio-与-javascript-的对应关系)
6. [两个容易混淆的细节](#6-两个容易混淆的细节)
7. [如何避免互相干扰](#7-如何避免互相干扰)
8. [如何通信](#8-如何通信)
9. [项目中的行程文件乐观锁](#9-项目中的行程文件乐观锁)
10. [with 语法](#10-with-语法)
11. [进程之间通过 stdio 交换消息：MCP 与 JSON-RPC](#11-进程之间通过-stdio-交换消息mcp-与-json-rpc)
12. [document_service 从建立连接到断开的完整过程](#12-document_service-从建立连接到断开的完整过程)

---

## 1. 项目中的并发结构

`travel_assistant` 没有显式创建线程的代码，运行时只有两个线程：

| 线程 | 负责的事 |
|---|---|
| 主线程 | 运行 `asyncio` 事件循环，MCP 会话连接在这里建立和保活（`harness.py:47-63`） |
| 工作线程 | 运行同步的行动循环 `agent_loop`：调用模型、执行工具、读写 `itinerary.md` |

关键代码位置（均在 `code/chapter02/travel_assistant/` 下）：

| 作用 | 位置 |
|---|---|
| 启动事件循环 | `run.py:56` 的 `asyncio.run(run_agent(...))` |
| 把行动循环放进工作线程 | `harness.py:97` 的 `asyncio.to_thread(agent_loop, ...)` |
| 工作线程把 MCP 调用投递回主线程 | `plugins/mcp_bridge.py:27`、`plugins/maps.py:16` 的 `asyncio.run_coroutine_threadsafe` |
| 保护行程文件的锁 | `plan_tools.py:14` 的 `Lock()` |
| 启动子进程 | `plugins/mcp_bridge.py:14-17` 用 `sys.executable` 启动 `documents_server.py`，通过标准输入输出通信 |

补充事实：

- 工具在 `loop.py:10-14` 中用普通 `for` 循环逐个执行，同一时刻只有一个工具在跑，没有并发。
- `route_experiment.py:28` 也用了一次 `asyncio.to_thread(registry.execute, call)`。
- 因为只有一个工作线程调用工具，`plan_tools.py` 里的锁目前不会发生争用，属于防御性写法。

---

## 2. 线程与进程

**进程**是一个正在运行的程序，有独立的内存空间。**线程**是进程内的执行单元，同一进程的线程共享内存。

| 对比项 | 进程 | 线程 |
|---|---|---|
| 内存 | 各自独立 | 共享 |
| 创建开销 | 大 | 小 |
| 数据交换 | 必须专门通信 | 直接读写同一个变量 |
| 一个崩溃 | 只影响自己 | 可能让整个进程崩溃 |
| 适用场景 | CPU 密集、需要隔离 | 等待类任务（网络、文件、子进程） |

**GIL（全局解释器锁）**：Python 默认构建下，同一时刻只有一个线程在执行 Python 字节码。因此多线程不能加速 CPU 计算，只适合处理"等待"。

与 JS 的类比：JS 没有普通线程（`Worker` 是独立线程且不共享内存），更接近 Python 的"进程"；Python 的线程可以共享内存，这是 JS 里没有的能力。

---

## 3. 并发怎么做

### 多线程：任务大部分时间在等待

```python
from concurrent.futures import ThreadPoolExecutor

def fetch(url):
    ...  # 网络请求

with ThreadPoolExecutor(max_workers=8) as pool:
    results = list(pool.map(fetch, urls))
```

`asyncio.to_thread` 内部用的也是线程池。

### 多进程：任务大部分时间在计算

```python
from concurrent.futures import ProcessPoolExecutor

def heavy(n):
    ...  # 纯计算

if __name__ == "__main__":
    with ProcessPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(heavy, numbers))
```

每个进程有自己的解释器和 GIL，能真正用上多核。macOS 和 Windows 下必须放在 `if __name__ == "__main__":` 里面。

### asyncio：大量等待，且不想开线程

```python
import asyncio

async def fetch(session, url):
    async with session.get(url) as response:
        return await response.text()

async def main():
    results = await asyncio.gather(*(fetch(session, u) for u in urls))
```

只有一个线程，靠任务在 `await` 处主动让出实现并发。

---

## 4. 事件循环

事件循环是**单线程里的任务调度器**：不断找出已经就绪的任务去执行，把等待时间重叠利用起来。它不会让计算变快。

```
while 有未完成的任务:
    找出已经就绪的任务
    依次执行
    碰到 await：暂停该任务，把控制权交回循环
    回到开头
```

**协作式切换**：任务只会在写明 `await` 的地方暂停。线程则由操作系统强制切换，随时可能被打断。

| 语法 | 含义 |
|---|---|
| `async def` | 定义协程函数，调用它得到协程对象，不会立即执行 |
| `await` | 等待期间暂停当前任务，让事件循环去跑别的任务 |
| `asyncio.gather(...)` | 多个任务并发进行，等全部完成 |
| `asyncio.run(main())` | 创建事件循环，运行直到 `main()` 结束，然后关闭 |

**最大的陷阱是阻塞**：只有一个线程，任何任务在 `await` 之外卡住，整个循环都会停摆。

```python
time.sleep(3)              # 错误：同步等待，卡住整个事件循环
await asyncio.sleep(3)     # 正确：暂停期间其他任务可以运行
```

常见阻塞调用：`time.sleep`、`requests.get`、普通文件读写、大部分 CPU 计算。遇到必须调用的阻塞函数，用 `asyncio.to_thread` 挪到别的线程。

---

## 5. asyncio 与 JavaScript 的对应关系

两者都是单线程、协作式并发，模型基本一致。

| 概念 | JavaScript | Python asyncio |
|---|---|---|
| 异步函数 | `async function` | `async def` |
| 等待并让出 | `await` | `await` |
| 并发执行，等全部完成 | `Promise.all([...])` | `await asyncio.gather(a(), b())` |
| 无论成功失败都等完 | `Promise.allSettled` | `asyncio.wait` / `TaskGroup` |
| 启动任务但不等它 | 直接调用 `fn()` | `asyncio.create_task(fn())` |
| 定时让出 | `setTimeout` | `asyncio.sleep` |

`Promise.all` 与 `asyncio.gather` 行为一致：按传入顺序返回结果，其中一个出错则整体抛出异常。

不同之处：

1. **事件循环是否自带**。JS 运行时天生有事件循环；Python 需要 `asyncio.run(main())` 显式启动，没有运行中的事件循环时 `await` 会报错。
2. **调用异步函数是否立即执行**。JS 调用即开始；Python 调用只生成协程对象，详见第 6 节。
3. **是否有线程可用**。Python 可以用 `asyncio.to_thread`；JS 只能拆分代码或交给 `Worker`。
4. **并发上限要自己控制**。`gather` 和 `Promise.all` 传多少就同时发起多少；Python 可用 `asyncio.Semaphore`。

---

## 6. 两个容易混淆的细节

### 调用异步函数不等于执行它

```js
// JS：调用即开始执行
const p = fetch(url);
await p;
```

```python
# Python：调用只生成协程对象，函数体一行都没执行
c = fetch(url)
await c   # 到这里才开始执行
```

三种"接管"方式：

| 写法 | 何时开始执行 | 是否等待完成 |
|---|---|---|
| `await c` | 执行到这一行时 | 等 |
| `await asyncio.gather(c1, c2)` | `gather` 被调用时，同时开始 | 等全部完成 |
| `asyncio.create_task(c)` | 立即开始 | 不等，之后可再 `await` 该任务 |

忘记 `await` 不会报错，只有一条 `RuntimeWarning: coroutine ... was never awaited` 警告。

### `asyncio.to_thread`：把阻塞函数放到线程里

```python
import time, asyncio

def slow_query():            # 普通同步函数，会卡住
    time.sleep(3)
    return "结果"

async def heartbeat():
    for i in range(6):
        print("心跳", i)
        await asyncio.sleep(0.5)

async def main():
    asyncio.create_task(heartbeat())
    result = await asyncio.to_thread(slow_query)   # 卡住的是后台线程
    print(result)

asyncio.run(main())
```

- 直接调用 `slow_query()`：事件循环被卡 3 秒，心跳全部延后。
- 用 `to_thread`：心跳每 0.5 秒打印一次，两件事同时进行。

过程：把函数交给后台线程执行；当前任务在 `await` 处暂停，把主线程交还事件循环；后台线程完成后结果送回，任务从 `await` 之后继续。

条件：传入的必须是 `def` 定义的同步函数，不能是 `async def`。

---

## 7. 如何避免互相干扰

干扰的根源是多个执行单元同时修改同一份数据（例如两个线程同时执行 `count = count + 1`）。

按优先级：

1. **不共享**。各单元只用局部变量，结果通过返回值交回（`pool.map` 即此做法）。
2. **加锁**。确实要改共享数据时，用 `threading.Lock` 包住"检查到修改结束"的完整过程：

   ```python
   with lock:
       if current_version != expected_version:
           raise ValueError("conflict")
       path.write_text(new_text)
   ```

   只锁写入不锁检查是无效的。
3. **用队列代替共享变量**。
4. **进程之间天然隔离**，普通 `Lock` 也只对单个进程有效。

原则：锁的粒度要小；多个锁按固定顺序获取，避免死锁。

---

## 8. 如何通信

### 线程之间

可以直接共享变量（配合锁），或用队列传递：

```python
import queue, threading

jobs = queue.Queue()

def worker():
    while True:
        item = jobs.get()
        if item is None:
            break
        print("处理", item)

threading.Thread(target=worker).start()
jobs.put("任务1")
jobs.put(None)  # 通知退出
```

`asyncio.run_coroutine_threadsafe` 也属于这一类：把一次调用投递给另一个线程，用返回的 `future` 取结果。

### 进程之间

内存不共享，数据必须能被 `pickle` 序列化：

```python
from multiprocessing import Pool, Queue, Pipe

with Pool(4) as pool:
    results = pool.map(heavy, numbers)     # 1. 返回值（最常用）

q = Queue(); q.put({"task": 1}); q.get()   # 2. 队列

parent, child = Pipe()
child.send("hello"); parent.recv()         # 3. 管道（一对一）
```

函数要定义在模块顶层，lambda 和打开的文件对象不能传。

---

## 9. 项目中的行程文件乐观锁

`plan_tools.py` 通过"内容版本号"防止基于过期内容的覆盖写入：

- `snapshot(path)`（`plan_tools.py:24-30`）：读取文件，返回 `exists`、SHA-256 版本号 `version` 和 `text`；文件不存在时版本为 `"missing"`。
- `read_plan`（`plan_tools.py:32-34`）：持锁后返回快照，模型由此拿到当前版本。
- `save_plan`（`plan_tools.py:36-53`）：持锁后先拍快照，与模型传入的 `expected_version` 比对；不一致返回 `version_conflict`，一致才写入。写入方式是先写临时文件再 `os.replace` 替换，避免留下半个文件。最后返回新版本号。
- `path_for`（`plan_tools.py:16-22`）：只允许操作 `itinerary.md`，并拒绝符号链接。

---

## 10. with 语法

`with` 的作用：**在一段代码开始前做准备工作，在这段代码结束时（无论正常结束还是出错）自动做收尾工作。** 最常见的用途是文件操作：开始前打开文件，结束时自动关闭。

### 用 JS 来理解

JS 没有 `with` 语句，同样的逻辑需要手写 `try ... finally`：

```js
import fs from "node:fs";

const fd = fs.openSync(path, "w");
try {
  fs.writeSync(fd, text);
} finally {
  fs.closeSync(fd);   // 不管成功还是出错，都保证关闭
}
```

Python 把这个固定套路压缩成一行：

```python
with open(path, "w") as f:
    f.write(text)
# 走到这里时文件已经关闭
```

| 对应关系 | JS | Python |
|---|---|---|
| 准备工作 | `fs.openSync` | `with` 后面的表达式 |
| 收尾工作 | `finally` 里的 `fs.closeSync` | 自动执行，不用写 |
| 中间使用的对象 | 变量 `fd` | `as` 后面的变量 `f` |

TS 5.2 的 `using` 声明与它非常接近，也是作用域结束时自动清理。

### 三个要点

1. **缩进内的代码就是"使用期间"。** 只有缩进在 `with` 下面的代码可以使用 `f`。退出缩进后文件已关闭，继续读写会报错。
2. **出错也会收尾。**

   ```python
   with open(path, "w") as f:
       f.write("开始")
       raise ValueError("中途出错")
   # 抛出异常之前，文件已经关闭
   ```

3. **不只用于文件。** 任何成对出现的操作都可以用 `with`：加锁与解锁、建立连接与断开、修改设置再恢复。对象只要实现两个约定方法即可：进入代码块时调用 `__enter__`（返回值就是 `as` 后面拿到的变量），离开时调用 `__exit__`（负责收尾）。思路类似 JS 的 `Symbol.iterator`：约定方法名，语言在特定时机自动调用。

### 项目中的用法

| 位置（`code/chapter02/travel_assistant/` 下） | 进入时 | 离开时 |
|---|---|---|
| `plan_tools.py:33`、`plan_tools.py:38` 的 `with lock:` | 获取锁，拿不到就等待 | 释放锁 |
| `plan_tools.py:46` 的 `with tempfile.NamedTemporaryFile(dir=output, delete=False) as stream:` | 在 `output` 目录创建并打开一个随机命名的临时文件 | 关闭文件（不删除，因为写了 `delete=False`，后面还要用它替换目标文件） |
| `harness.py:47`、`harness.py:68` 的 `async with ... as stack:` | 开始登记需要清理的资源 | 按相反顺序逐一清理，例如断开 MCP 连接 |

`async with` 是 `with` 的异步版本：准备和收尾本身可能需要等待，因此只能写在 `async def` 函数里。

---

## 11. 进程之间通过 stdio 交换消息：MCP 与 JSON-RPC

承接第 8 节的"进程之间"。项目的 MCP 资料服务没有用 `multiprocessing`，而是让主程序把另一个脚本作为子进程启动，双方通过标准输入输出传递一行一行的 JSON 文本（格式是 JSON-RPC）。

### 项目中的用法

| 作用 | 位置（`code/chapter02/travel_assistant/` 下） |
|---|---|
| 描述要启动的命令：`sys.executable` 加上 `documents_server.py` | `plugins/mcp_bridge.py:14-17` |
| 启动子进程，拿到两条管道 `reader`、`writer` | `plugins/mcp_bridge.py:18` |
| 建立会话、握手、获取工具列表 | `plugins/mcp_bridge.py:19-21` |
| 调用工具 `read_document` | `plugins/mcp_bridge.py:28` |
| 服务端注册工具 | `plugins/documents_server.py:14-17` |
| 服务端开始通过标准输入输出收发消息 | `plugins/documents_server.py:20` |

`documents_server.py:20` 的 `server.run(transport="stdio")`：

- `server` 是 `documents_server.py:11` 创建的 `FastMCP("旅行资料")` 实例，上面注册了 `read_document` 工具。
- `.run()` 开始监听请求，并阻塞到进程结束。
- `transport="stdio"` 规定用标准输入输出作为通信通道。
- 它写在 `if __name__ == "__main__":` 里，所以被 `import` 时不会启动。

### 两个进程是怎么连起来的

| 进程 | 角色 |
|---|---|
| 主程序（`harness.py` 调用 `mcp_bridge.py`） | 客户端：启动子进程，发起调用 |
| 子进程（`documents_server.py`） | 服务端：执行 `read_document` |

`StdioServerParameters(command=sys.executable, args=[...documents_server.py])` 相当于执行 `python documents_server.py`。启动后 `stdio_client` 返回两个对象：

- `writer` 接在子进程的 `stdin` 上，主程序往里写请求。
- `reader` 接在子进程的 `stdout` 上，主程序从里面读响应。

```text
主程序（客户端）                          子进程（documents_server.py）
      │                                            │
      │ 请求：写入 writer ───────────────────────▶ │ 从 stdin 读出，执行工具
      │ 响应：从 reader 读出 ◀───────────────────── │ 向 stdout 写入
```

每个进程默认有三个标准流：

| 文件描述符 | 名称 | 本项目中的用途 |
|---|---|---|
| 0 | `stdin` | 接收请求 |
| 1 | `stdout` | 发送响应 |
| 2 | `stderr` | 错误输出，不参与协议通信 |

### 用 JS 来理解

Node 的 `child_process.spawn` 做的是同一件事：

```js
import { spawn } from "node:child_process";

const child = spawn("python", ["documents_server.py"]);

child.stdin.write(JSON.stringify(request) + "\n");   // 往子进程的 stdin 写
child.stdout.on("data", (chunk) => { /* 读子进程的 stdout */ });
```

| 对应关系 | Node | 项目的 MCP 代码 |
|---|---|---|
| 启动子进程 | `spawn(cmd, args)` | `stdio_client(StdioServerParameters(command=..., args=[...]))` |
| 写请求 | `child.stdin.write(...)` | `writer` |
| 读响应 | `child.stdout.on("data", ...)` | `reader` |
| 把对象变成文本、再还原 | 手写 `JSON.stringify` / `JSON.parse` | `ClientSession` 内部完成 |

区别在于 MCP 的 SDK 已经把"编码、写入、读取、解析、按编号配对"都封装好了，项目代码里没有手写 JSON。

### 一次调用的过程

1. 主程序调用 `session.call_tool("read_document", arguments)`（`plugins/mcp_bridge.py:28`）。
2. SDK 把请求编码成一行 JSON，经 `writer` 写入管道。
3. 子进程从 `stdin` 读出这一行，解析后执行 `read_document`。
4. 子进程把结果编码成一行 JSON，写入 `stdout`。
5. 主程序从 `reader` 读出这一行，按 `id` 找到对应的调用并返回结果。

消息由 SDK 生成，内容大致如下：

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"read_document","arguments":{"name":"paris.md"}}}
{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"…文件内容…"}]}}
```

### JSON-RPC 是什么

JSON-RPC 是一种**消息格式**：用 JSON 描述一次函数调用及其结果。它解决的问题是：函数在另一个进程里，不能直接调用，双方之间只能传递字节，所以必须约定"调用什么、传什么参数、结果和错误怎么表示、响应怎么对应到请求"。

它只定义了三种消息：

| 消息 | 字段 | 作用 |
|---|---|---|
| 请求 | `method`、`params`、`id` | 调用什么、传什么参数、这次调用的编号 |
| 成功响应 | `id`、`result` | 用相同的 `id` 对应请求，带上结果 |
| 失败响应 | `id`、`error`（含 `code`、`message`） | 用相同的 `id` 对应请求，说明错误 |

`id` 的作用是把响应和请求对上号：连续发出多个请求时，先返回的响应不一定属于第一个请求。

选择 JSON 作为载体的原因和代价：

- 所有语言都能解析，调用方和被调用方可以用不同的语言编写。
- 与传输方式无关，同一条消息可以放进管道，也可以放进 HTTP 请求。
- 人能直接读懂，便于排查。
- 代价是体积比二进制大、解析更慢；调用工具属于低频场景，可以忽略。

在 MCP 中的意义：客户端与服务器只按这种格式收发消息，互不关心对方用什么语言、什么方式实现。所以 `mcp_bridge.py` 只负责发请求和等结果，`documents_server.py` 只负责用 `@server.tool()` 注册函数。

### 约定与限制

- **一行一条消息。** 换行符是消息之间的分界，消息内部不能有换行。
- **`stdout` 只能放协议消息。** 在 `documents_server.py` 里写 `print("调试信息")`，这一行会和响应进入同一条管道，主程序读到后按 JSON 解析失败，通信出错。原因是 `print` 默认写到 `sys.stdout`，MCP 服务器在 `stdio` 模式下也把响应写到 `sys.stdout`。调试信息应写到 `sys.stderr`。
- **读过的内容不保留。** 管道里的内容被读走后就没了。
- **只能用于同一台机器。** 管道由操作系统在本机创建，无法跨过网络。

### 纠正过的几个误解

| 误解 | 实际情况 |
|---|---|
| "`stdin` 是用来读的，怎么会往 `stdin` 写" | 方向以子进程的视角命名：`stdin` 是子进程的输入，由子进程读；写入这个动作由管道另一端的主程序完成 |
| "相当于两个程序读写同一个公共文件" | 相似之处是双方约定文本格式，一方写、另一方读。不同之处是管道在内存里而不是磁盘上，是两条单向通道而不是一个共用位置，内容读走即消失，对方写完一行后这边立刻能读到 |
| "JSON-RPC 只能用于本机的父子进程" | JSON-RPC 只是消息格式，与传输方式无关，可以通过管道、HTTP、WebSocket 传递 |
| "stdio 必须是父子进程" | 父子进程最常见，但不要求亲缘关系，只要两个进程能接到同一组管道上即可，例如命令行管道 `python a.py \| python b.py` |

### MCP 的两种传输方式

| | stdio | HTTP |
|---|---|---|
| 服务器位置 | 与调用方在同一台机器 | 可以在任何机器上 |
| 谁启动服务器 | 调用方启动 | 服务器自行运行 |
| 连接方式 | 管道 | 网络 |
| 适用场景 | 访问本地资源的工具，例如读取本地文件 | 部署在远程、供多个客户端共用的服务 |

两种方式的消息格式相同，都是 JSON-RPC。

---

## 12. document_service 从建立连接到断开的完整过程

承接第 11 节。这一节把 `plugins/mcp_bridge.py` 的 `document_service` 从开始调用到断开连接的全过程串起来，重点说明其中每个 `asyncio` 调用的作用，以及它与跨进程通信的关系。

整个过程分三个阶段：进入时打开连接并登记工具；停在 `yield` 处等待模型使用工具；最后由 `harness.py` 的返回触发关闭。

### 参与者

这条链路上有两个进程和两个线程：

```text
主进程                                                子进程
┌──────────────────────────────────────────┐
│ 主线程（事件循环）                         │
│   ClientSession  ──标准输入输出（管道）──▶ │ documents_server.py
│      ▲                                   │  └ 读取文件
│      │ 把请求交回事件循环                  │
│ 工作线程                                  │
│   agent_loop → registry.execute          │
│      → read_remote ── 等待结果            │
└──────────────────────────────────────────┘
```

| 参与者 | 负责的事 |
|---|---|
| 主线程 | 事件循环在这里运行；MCP 会话只能在这个线程里使用 |
| 工作线程 | 同步的行动循环在这里运行；模型每次调用工具都发生在这里 |
| 子进程 | 由 `plugins/mcp_bridge.py:18` 启动，真正读取文件的地方，通过标准输入输出和主进程交换消息 |

`asyncio` 在其中负责两件事：让主线程在和子进程通信时不被阻塞；让工作线程能把请求交回主线程。

### 涉及的 asyncio 调用

路径均在 `code/chapter02/travel_assistant/` 下。

| 调用 | 位置 | 作用 |
|---|---|---|
| `asyncio.run(run_agent(...))` | `run.py:56` | 创建事件循环，整个程序的起点 |
| `await session.initialize()`、`await session.list_tools()` | `plugins/mcp_bridge.py:20-21` | 向子进程发请求并等响应；等待期间主线程可以处理其他消息 |
| `asyncio.get_running_loop()` | `plugins/mcp_bridge.py:23` | 取得主线程的事件循环，保存起来供工作线程使用 |
| `asyncio.to_thread(agent_loop, ...)` | `harness.py:97` | 把同步的行动循环放到工作线程运行，主线程继续运行事件循环 |
| `asyncio.run_coroutine_threadsafe(..., loop)` | `plugins/mcp_bridge.py:27` | 工作线程把 `session.call_tool` 提交给主线程的事件循环 |
| `future.result(timeout=35)` | `plugins/mcp_bridge.py:31` | 工作线程原地等待结果，超时就取消请求并报错 |

`run_coroutine_threadsafe` 和 JS 里的 `postMessage` 很像：工作线程自己不能做这件事，就把任务发给主线程，然后等主线程把结果传回来。

### 阶段一：建立连接（主线程）

起点是 `harness.py:50`：

```python
await stack.enter_async_context(document_service(registry))
```

`document_service(registry)` 被 `@asynccontextmanager` 装饰过，调用它只创建一个对象，函数体要等 `enter_async_context` 才开始执行。类比 JS 生成器：`yield` 之前的代码在进入时执行，`yield` 之后的代码在离开时执行。

| 顺序 | 位置（`plugins/mcp_bridge.py`） | 动作 |
|---|---|---|
| 1 | 第 11-12 行 | 导入 `mcp` SDK |
| 2 | 第 14-17 行 | 组装启动参数：用当前的 Python 解释器运行 `documents_server.py` |
| 3 | 第 18 行 | 启动服务子进程，进入 `stdio_client`，取得 `reader` 和 `writer` |
| 4 | 第 19 行 | 进入 `ClientSession`，读超时设为 30 秒 |
| 5 | 第 20 行 | 调用 `initialize()`：把握手消息写进子进程的标准输入，然后 `await`。等待期间主线程没有卡住，子进程写回响应后这一行才继续 |
| 6 | 第 21-22 行 | 用同样的方式调用 `list_tools()`，再用 `next()` 从返回的列表里找到 `read_document` 的定义 |
| 7 | 第 23 行 | 保存事件循环 |
| 8 | 第 25-41 行 | 定义 `read_remote`，只创建函数，不执行 |
| 9 | 第 43-44 行 | 调用 `registry.add`，把 `read_remote` 以 `read_document` 的名字存进注册表。这里没有括号，不是调用它 |
| 10 | 第 45 行 | 执行到 `yield` 停下，连接保持打开，控制权回到 `harness.py` |

`next()` 是 Python 的内置函数，和 `print`、`len` 同类，不是模型可以调用的工具。它返回第一个满足条件的元素；一个都没有时抛出 `StopIteration`。

### 阶段二：每次调用工具（两个线程配合）

1. `harness.py:97` 调用 `asyncio.to_thread`，把行动循环放到工作线程；主线程回到事件循环。
2. 模型要求调用 `read_document`，工作线程通过 `registry.execute` 执行 `read_remote`。
3. `plugins/mcp_bridge.py:27` 调用 `run_coroutine_threadsafe`，把 `session.call_tool` 交给主线程的事件循环，并得到一个 `future`。
4. 主线程的事件循环执行 `session.call_tool`：把请求写进子进程的标准输入，等待子进程从标准输出返回结果。
5. 子进程读取文件，把结果写回标准输出；主线程收到后把结果放进 `future`。
6. 工作线程在 `plugins/mcp_bridge.py:31` 等待 `future.result(35)`，拿到结果后整理成字典返回给行动循环：出错时返回 `{"ok": False, ...}`，否则返回读到的内容。

模型每调用一次工具，这六步就重复一次。

### 阶段三：断开连接（主线程）

1. 行动循环结束，`harness.py:100` 执行 `return answer`。这一行还在 `async with` 的代码块里面，代码块到此结束。
2. `harness.py:63` 的 `yield` 恢复，`assemble` 执行完，`harness.py:47` 的 `AsyncExitStack` 关闭它打开的对象。
3. `plugins/mcp_bridge.py:45` 的 `yield` 恢复，函数执行完，外层两个 `async with` 按相反顺序退出：第 19 行关闭会话，第 18 行结束子进程。

行动循环中途出错时也会走同样的关闭流程，区别只是 `harness.py:100` 的 `return` 不会执行。

`harness.py:101-105` 还有一组 `try/finally`，它在 `return answer` 之前执行，只负责把对话记录写入 `messages.json`，和关闭连接无关。

### 为什么要分成两个线程

如果行动循环直接在主线程上运行，`read_remote` 等待结果时会把主线程卡住，事件循环就没有机会去读取子进程写回的消息，结果永远等不到。

这和 JS 里在主线程发同步请求是同一个问题：请求发出去了，但处理响应的代码没有机会运行。所以行动循环被放到工作线程，主线程只负责和子进程通信。
