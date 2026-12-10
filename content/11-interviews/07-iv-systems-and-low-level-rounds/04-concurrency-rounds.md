---
title: Concurrency Rounds
summary: The concurrency questions interviewers ask and how to answer them with deterministic code - forcing an order between threads with condition variables and semaphores, producer-consumer, reader-writer locks and writer starvation, and spotting deadlocks with the four Coffman conditions and a lock order.
---

Concurrency questions in interviews come in two flavours. **Coordination puzzles** ("three threads print
in order", "print foo and bar alternately", "zero, even, odd") test whether you can force an order with
the right primitive. **Design and review questions** ("implement a reader-writer lock", "why does this
deadlock?", "what's wrong with this queue?") test whether you understand what the primitives guarantee.
The Systems track's concurrency modules cover the machinery in depth; here we focus on the interview
patterns, and on writing code whose output is the same on every run.

## Forcing an order

The universal tool is **a shared state variable protected by a mutex, plus a condition variable**: each
thread waits until the state says it's its turn, does its step, advances the state and notifies. Three
rules that interviewers check:

1. **Always wait with a predicate** (`cv.wait(lock, [&]{ return turn == me; })`), never a bare `wait`:
   condition variables have spurious wake-ups, and the notification might have happened before you started
   waiting (a lost wake-up).
2. Modify the state **while holding the mutex**, even if it is atomic; otherwise the waiter can check the
   predicate, miss the change, and sleep forever.
3. Use `notify_all` when different threads wait for different conditions on the same condition variable;
   `notify_one` might wake the wrong one, which goes back to sleep, and the right one never wakes.

C++20 adds lighter tools: `std::binary_semaphore` / `std::counting_semaphore` (a "permit" that one thread
releases and another acquires) and `std::latch` / `std::barrier`. Semaphores make "print in order" short:

```cpp run
#include <iostream>
#include <semaphore>
#include <string>
#include <thread>
#include <vector>

int main() {
    std::binary_semaphore secondMayRun{0}, thirdMayRun{0};
    std::string out;                                    // written in a forced order: no race
    std::vector<std::thread> threads;
    // Start them in the "wrong" order on purpose.
    threads.emplace_back([&] { thirdMayRun.acquire(); out += "third"; });
    threads.emplace_back([&] { secondMayRun.acquire(); out += "second "; thirdMayRun.release(); });
    threads.emplace_back([&] { out += "first "; secondMayRun.release(); });
    for (auto& t : threads) t.join();
    std::cout << out << '\n';
}
```

```output
first second third
```

The `release` in one thread **synchronizes with** the `acquire` in the next, so each append happens after
the previous one: there is no data race on `out`, and the output is fixed. That reasoning ("A happens
before B because...") is exactly what to say when asked "is this thread-safe?"

## Producer-consumer

The bounded blocking queue from the knowledge-round module is the standard answer: one mutex, two condition
variables (`notFull`, `notEmpty`), predicates on both waits, and a `close()` that wakes everybody. The
follow-ups: "why two condition variables?" (producers and consumers wait for different conditions, so
one variable would need `notify_all`); "how do consumers know to stop?" (a closed flag, or a poison-pill item
per consumer); "how would you make it lock-free?" (single producer and single consumer: a ring buffer with
two atomic counters; multi-producer: much harder, mention a bounded MPMC queue with per-slot sequence
numbers).

## Reader-writer locks

`std::shared_mutex` lets many readers hold the lock at once (`lock_shared`) or one writer exclusively
(`lock`). The design question is **fairness**:

- **Reader preference** (let new readers in while others read) maximizes read throughput but can
  **starve writers** forever under a steady stream of readers.
- **Writer preference** (once a writer is waiting, new readers wait too) prevents that, at the cost of
  read throughput, and can starve readers under constant writes.
- Real implementations often alternate or queue arrivals (phase-fair locks).

The standard doesn't specify `std::shared_mutex`'s policy. For read-mostly data, interviewers also like to
hear the alternatives: an atomic `shared_ptr` to an immutable snapshot (readers never block, writers copy
and swap), RCU, or seqlocks.

## Deadlock

A deadlock needs all four **Coffman conditions**: mutual exclusion, hold-and-wait (holding one lock while
waiting for another), no preemption, and a **circular wait**. You break it by breaking one, almost always
the circular wait, with a **global lock order**: if every thread acquires locks in the same order, no
cycle can form.

```cpp
void transfer(Account& from, Account& to, long amount) {
    std::lock_guard a(from.m);            // thread 1: transfer(x, y)  locks x then y
    std::lock_guard b(to.m);              // thread 2: transfer(y, x)  locks y then x   -> deadlock
    from.balance -= amount;
    to.balance += amount;
}
```

Fixes, in the order interviewers like to hear them: `std::scoped_lock lock(from.m, to.m);` (locks both with
a deadlock-avoidance algorithm); or order by a stable key (account id, or address with `std::less`); and
never call unknown code (callbacks, virtual functions of other objects) while holding a lock. Other
deadlock shapes to recognize in review: a thread joining itself or joining a thread that waits for a lock it
holds; re-locking a non-recursive mutex in a nested call; waiting on a future from inside the only worker
thread that would complete it.

:::quiz
What can go wrong with this consumer?

```cpp
std::unique_lock lock(m);
if (queue.empty()) cv.wait(lock);
auto item = queue.front();
queue.pop();
```

- [ ] Nothing, as long as producers call `notify_one` after pushing
- [x] A spurious wake-up, or another consumer taking the item first, leaves the queue empty and `front()` is
  undefined behavior
- [ ] `cv.wait` doesn't release the mutex, so producers deadlock
- [ ] `unique_lock` can't be used with condition variables

`if` checks once. After waking, the condition may not hold, so it must be re-checked: `while
(queue.empty()) cv.wait(lock);` or `cv.wait(lock, [&]{ return !queue.empty(); });`.
:::

:::quiz
Thread 1 runs `transfer(a, b)` and thread 2 runs `transfer(b, a)` with the code above. Which change does
**not** prevent the deadlock?

- [ ] Replacing both guards with `std::scoped_lock lock(from.m, to.m);`
- [ ] Always locking the account with the smaller id first
- [x] Making `balance` a `std::atomic<long>` and keeping both locks as they are
- [ ] Using one global mutex for all transfers

Atomic balances change nothing about the lock acquisition order: each thread can still hold one mutex while
waiting for the other. (Atomics alone, without locks, would avoid deadlock but break the invariant that a
transfer is all-or-nothing as seen by other threads.)
:::

:::exercise Print FooBar alternately {easy}
Two threads share a `FooBar` object. One calls `foo()`, which calls `printFoo()` `n` times; the other calls
`bar()`, which calls `printBar()` `n` times. Add synchronization so the output is always `foobar` repeated
`n` times, whichever thread starts first.

**Input:** one `n` per line (`1 <= n <= 1000`).

**Output:** per line, `n` copies of `foobar` on one line.

```cpp starter
#include <condition_variable>
#include <functional>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>

class FooBar {
public:
    explicit FooBar(int n) : n_(n) {}
    void foo(const std::function<void()>& printFoo) {
        for (int i = 0; i < n_; ++i) printFoo();
    }
    void bar(const std::function<void()>& printBar) {
        (void)printBar;   // TODO
    }

private:
    int n_;
};

int main() {
    int n;
    while (std::cin >> n) {
        FooBar fb(n);
        std::string out;
        std::thread b([&] { fb.bar([&] { out += "bar"; }); });   // started first on purpose
        std::thread a([&] { fb.foo([&] { out += "foo"; }); });
        a.join();
        b.join();
        std::cout << out << '\n';
    }
}
```

```cpp solution
#include <condition_variable>
#include <functional>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>

class FooBar {
public:
    explicit FooBar(int n) : n_(n) {}
    void foo(const std::function<void()>& printFoo) {
        for (int i = 0; i < n_; ++i) {
            std::unique_lock lock(m_);
            cv_.wait(lock, [&] { return fooTurn_; });
            printFoo();
            fooTurn_ = false;
            cv_.notify_all();
        }
    }
    void bar(const std::function<void()>& printBar) {
        for (int i = 0; i < n_; ++i) {
            std::unique_lock lock(m_);
            cv_.wait(lock, [&] { return !fooTurn_; });
            printBar();
            fooTurn_ = true;
            cv_.notify_all();
        }
    }

private:
    int n_;
    std::mutex m_;
    std::condition_variable cv_;
    bool fooTurn_ = true;
};

int main() {
    int n;
    while (std::cin >> n) {
        FooBar fb(n);
        std::string out;
        std::thread b([&] { fb.bar([&] { out += "bar"; }); });
        std::thread a([&] { fb.foo([&] { out += "foo"; }); });
        a.join();
        b.join();
        std::cout << out << '\n';
    }
}
```

```hint
One boolean "whose turn is it", one mutex, one condition variable. Each iteration: lock, wait until it's
your turn, print, flip the turn, notify.
```

```hint
Printing inside the critical section is what makes appending to the shared `out` string race-free: every
append happens-before the next one through the mutex.
```

```checks
must wait\s*\(\s*\w+\s*, :: Wait with a predicate.
```

```stdin
1
3
```

```expected
foobar
foobarfoobarfoobar
```

```stdin
1000
2
```

```expected hidden
foobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobarfoobar
foobarfoobar
```
:::

:::exercise Zero, even, odd {medium}
Three threads share a `ZeroEvenOdd(n)` object: one calls `zero()`, one `even()`, one `odd()`. Together they
must print `0 1 0 2 0 3 ... 0 n`: a zero before every number, and the numbers `1..n` in order, where
`zero()` prints only zeros, `odd()` only odd numbers and `even()` only even numbers.

**Input:** one `n` per line (`1 <= n <= 2000`).

**Output:** per line the concatenated sequence without separators, e.g. `0102030405` for `n = 5`.

```cpp starter
#include <condition_variable>
#include <functional>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>

class ZeroEvenOdd {
public:
    explicit ZeroEvenOdd(int n) : n_(n) {}
    void zero(const std::function<void(int)>& print) { for (int i = 0; i < n_; ++i) print(0); }
    void even(const std::function<void(int)>& print) { (void)print; }
    void odd(const std::function<void(int)>& print) { (void)print; }

private:
    int n_;
};

int main() {
    int n;
    while (std::cin >> n) {
        ZeroEvenOdd z(n);
        std::string out;
        auto print = [&](int x) { out += std::to_string(x); };
        std::thread t3([&] { z.odd(print); });
        std::thread t2([&] { z.even(print); });
        std::thread t1([&] { z.zero(print); });
        t1.join();
        t2.join();
        t3.join();
        std::cout << out << '\n';
    }
}
```

```cpp solution
#include <condition_variable>
#include <functional>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>

class ZeroEvenOdd {
public:
    explicit ZeroEvenOdd(int n) : n_(n) {}

    void zero(const std::function<void(int)>& print) {
        for (int i = 1; i <= n_; ++i) {
            std::unique_lock lock(m_);
            cv_.wait(lock, [&] { return state_ == 0; });
            print(0);
            state_ = i % 2 ? 1 : 2;     // who prints next
            next_ = i;
            cv_.notify_all();
        }
    }
    void odd(const std::function<void(int)>& print) { run(print, 1, 1); }
    void even(const std::function<void(int)>& print) { run(print, 2, 2); }

private:
    void run(const std::function<void(int)>& print, int myState, int first) {
        for (int i = first; i <= n_; i += 2) {
            std::unique_lock lock(m_);
            cv_.wait(lock, [&] { return state_ == myState; });
            print(next_);
            state_ = 0;
            cv_.notify_all();
        }
    }

    int n_;
    int state_ = 0;   // 0: zero's turn, 1: odd's turn, 2: even's turn
    int next_ = 0;
    std::mutex m_;
    std::condition_variable cv_;
};

int main() {
    int n;
    while (std::cin >> n) {
        ZeroEvenOdd z(n);
        std::string out;
        auto print = [&](int x) { out += std::to_string(x); };
        std::thread t3([&] { z.odd(print); });
        std::thread t2([&] { z.even(print); });
        std::thread t1([&] { z.zero(print); });
        t1.join();
        t2.join();
        t3.join();
        std::cout << out << '\n';
    }
}
```

```hint
Use a three-valued turn: 0 means "zero prints next", 1 "odd prints next", 2 "even prints next". After
printing the zero before `i`, the zero thread sets the turn by the parity of `i`.
```

```hint
Each of the odd and even threads knows how many numbers it prints (`ceil(n/2)` and `floor(n/2)`): loop
over exactly its own numbers. Three different conditions on one condition variable need `notify_all`.
```

```checks
must condition_variable|semaphore :: Coordinate with condition variables or semaphores.
```

```stdin
2
5
1
```

```expected
0102
0102030405
01
```

```stdin
12
2000
```

```expected hidden
010203040506070809010011012
0102030405060708090100110120130140150160170180190200210220230240250260270280290300310320330340350360370380390400410420430440450460470480490500510520530540550560570580590600610620630640650660670680690700710720730740750760770780790800810820830840850860870880890900910920930940950960970980990100010101020103010401050106010701080109011001110112011301140115011601170118011901200121012201230124012501260127012801290130013101320133013401350136013701380139014001410142014301440145014601470148014901500151015201530154015501560157015801590160016101620163016401650166016701680169017001710172017301740175017601770178017901800181018201830184018501860187018801890190019101920193019401950196019701980199020002010202020302040205020602070208020902100211021202130214021502160217021802190220022102220223022402250226022702280229023002310232023302340235023602370238023902400241024202430244024502460247024802490250025102520253025402550256025702580259026002610262026302640265026602670268026902700271027202730274027502760277027802790280028102820283028402850286028702880289029002910292029302940295029602970298029903000301030203030304030503060307030803090310031103120313031403150316031703180319032003210322032303240325032603270328032903300331033203330334033503360337033803390340034103420343034403450346034703480349035003510352035303540355035603570358035903600361036203630364036503660367036803690370037103720373037403750376037703780379038003810382038303840385038603870388038903900391039203930394039503960397039803990400040104020403040404050406040704080409041004110412041304140415041604170418041904200421042204230424042504260427042804290430043104320433043404350436043704380439044004410442044304440445044604470448044904500451045204530454045504560457045804590460046104620463046404650466046704680469047004710472047304740475047604770478047904800481048204830484048504860487048804890490049104920493049404950496049704980499050005010502050305040505050605070508050905100511051205130514051505160517051805190520052105220523052405250526052705280529053005310532053305340535053605370538053905400541054205430544054505460547054805490550055105520553055405550556055705580559056005610562056305640565056605670568056905700571057205730574057505760577057805790580058105820583058405850586058705880589059005910592059305940595059605970598059906000601060206030604060506060607060806090610061106120613061406150616061706180619062006210622062306240625062606270628062906300631063206330634063506360637063806390640064106420643064406450646064706480649065006510652065306540655065606570658065906600661066206630664066506660667066806690670067106720673067406750676067706780679068006810682068306840685068606870688068906900691069206930694069506960697069806990700070107020703070407050706070707080709071007110712071307140715071607170718071907200721072207230724072507260727072807290730073107320733073407350736073707380739074007410742074307440745074607470748074907500751075207530754075507560757075807590760076107620763076407650766076707680769077007710772077307740775077607770778077907800781078207830784078507860787078807890790079107920793079407950796079707980799080008010802080308040805080608070808080908100811081208130814081508160817081808190820082108220823082408250826082708280829083008310832083308340835083608370838083908400841084208430844084508460847084808490850085108520853085408550856085708580859086008610862086308640865086608670868086908700871087208730874087508760877087808790880088108820883088408850886088708880889089008910892089308940895089608970898089909000901090209030904090509060907090809090910091109120913091409150916091709180919092009210922092309240925092609270928092909300931093209330934093509360937093809390940094109420943094409450946094709480949095009510952095309540955095609570958095909600961096209630964096509660967096809690970097109720973097409750976097709780979098009810982098309840985098609870988098909900991099209930994099509960997099809990100001001010020100301004010050100601007010080100901010010110101201013010140101501016010170101801019010200102101022010230102401025010260102701028010290103001031010320103301034010350103601037010380103901040010410104201043010440104501046010470104801049010500105101052010530105401055010560105701058010590106001061010620106301064010650106601067010680106901070010710107201073010740107501076010770107801079010800108101082010830108401085010860108701088010890109001091010920109301094010950109601097010980109901100011010110201103011040110501106011070110801109011100111101112011130111401115011160111701118011190112001121011220112301124011250112601127011280112901130011310113201133011340113501136011370113801139011400114101142011430114401145011460114701148011490115001151011520115301154011550115601157011580115901160011610116201163011640116501166011670116801169011700117101172011730117401175011760117701178011790118001181011820118301184011850118601187011880118901190011910119201193011940119501196011970119801199012000120101202012030120401205012060120701208012090121001211012120121301214012150121601217012180121901220012210122201223012240122501226012270122801229012300123101232012330123401235012360123701238012390124001241012420124301244012450124601247012480124901250012510125201253012540125501256012570125801259012600126101262012630126401265012660126701268012690127001271012720127301274012750127601277012780127901280012810128201283012840128501286012870128801289012900129101292012930129401295012960129701298012990130001301013020130301304013050130601307013080130901310013110131201313013140131501316013170131801319013200132101322013230132401325013260132701328013290133001331013320133301334013350133601337013380133901340013410134201343013440134501346013470134801349013500135101352013530135401355013560135701358013590136001361013620136301364013650136601367013680136901370013710137201373013740137501376013770137801379013800138101382013830138401385013860138701388013890139001391013920139301394013950139601397013980139901400014010140201403014040140501406014070140801409014100141101412014130141401415014160141701418014190142001421014220142301424014250142601427014280142901430014310143201433014340143501436014370143801439014400144101442014430144401445014460144701448014490145001451014520145301454014550145601457014580145901460014610146201463014640146501466014670146801469014700147101472014730147401475014760147701478014790148001481014820148301484014850148601487014880148901490014910149201493014940149501496014970149801499015000150101502015030150401505015060150701508015090151001511015120151301514015150151601517015180151901520015210152201523015240152501526015270152801529015300153101532015330153401535015360153701538015390154001541015420154301544015450154601547015480154901550015510155201553015540155501556015570155801559015600156101562015630156401565015660156701568015690157001571015720157301574015750157601577015780157901580015810158201583015840158501586015870158801589015900159101592015930159401595015960159701598015990160001601016020160301604016050160601607016080160901610016110161201613016140161501616016170161801619016200162101622016230162401625016260162701628016290163001631016320163301634016350163601637016380163901640016410164201643016440164501646016470164801649016500165101652016530165401655016560165701658016590166001661016620166301664016650166601667016680166901670016710167201673016740167501676016770167801679016800168101682016830168401685016860168701688016890169001691016920169301694016950169601697016980169901700017010170201703017040170501706017070170801709017100171101712017130171401715017160171701718017190172001721017220172301724017250172601727017280172901730017310173201733017340173501736017370173801739017400174101742017430174401745017460174701748017490175001751017520175301754017550175601757017580175901760017610176201763017640176501766017670176801769017700177101772017730177401775017760177701778017790178001781017820178301784017850178601787017880178901790017910179201793017940179501796017970179801799018000180101802018030180401805018060180701808018090181001811018120181301814018150181601817018180181901820018210182201823018240182501826018270182801829018300183101832018330183401835018360183701838018390184001841018420184301844018450184601847018480184901850018510185201853018540185501856018570185801859018600186101862018630186401865018660186701868018690187001871018720187301874018750187601877018780187901880018810188201883018840188501886018870188801889018900189101892018930189401895018960189701898018990190001901019020190301904019050190601907019080190901910019110191201913019140191501916019170191801919019200192101922019230192401925019260192701928019290193001931019320193301934019350193601937019380193901940019410194201943019440194501946019470194801949019500195101952019530195401955019560195701958019590196001961019620196301964019650196601967019680196901970019710197201973019740197501976019770197801979019800198101982019830198401985019860198701988019890199001991019920199301994019950199601997019980199902000
```
:::

:::exercise Writer-preferring reader-writer lock {hard}
Implement `RWLock` with `lockShared`/`unlockShared` and `lock`/`unlock`, using one `std::mutex` and
condition variables (not `std::shared_mutex`):

- any number of readers may hold the lock together; a writer holds it alone;
- **writer preference**: once a writer is waiting, newly arriving readers wait until no writer is waiting
  or writing (readers already inside finish normally);
- `waitingWriters()` returns the number of writers currently blocked in `lock()` (the test uses it).

The harness runs three scenarios. Its output depends only on the lock's guarantees, not on timing:

- `stress R W K`: `R` reader threads and `W` writer threads each do `K` operations; the harness checks the
  exclusion invariants with atomics and prints `value V violations X`.
- `concurrent`: a reader holds the lock while a second reader tries to enter; prints whether both were
  inside together.
- `preference`: reader 1 holds the lock, a writer starts waiting, then reader 2 arrives; prints the order
  in which the writer and reader 2 got the lock.

**Input:** one scenario per line. **Output:** one line per scenario.

```cpp starter
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

class RWLock {
public:
    void lockShared() { m_.lock(); }
    void unlockShared() { m_.unlock(); }
    void lock() { m_.lock(); }
    void unlock() { m_.unlock(); }
    int waitingWriters() { return 0; }

private:
    std::mutex m_;
};

bool waitFor(const std::atomic<bool>& flag) {   // bounded wait, so a broken lock can't hang the test
    for (int i = 0; i < 2000 && !flag.load(); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    return flag.load();
}
void spinUntil(const std::atomic<bool>& flag) {   // unbounded: main always sets these flags
    while (!flag.load()) std::this_thread::sleep_for(std::chrono::milliseconds(1));
}

int main() {
    std::string scenario;
    while (std::cin >> scenario) {
        RWLock rw;
        if (scenario == "stress") {
            int r, w, k;
            std::cin >> r >> w >> k;
            std::atomic<int> readers{0}, writers{0}, violations{0};
            long long value = 0;
            std::vector<std::thread> ts;
            for (int i = 0; i < w; ++i)
                ts.emplace_back([&] {
                    for (int j = 0; j < k; ++j) {
                        rw.lock();
                        if (writers.fetch_add(1) != 0 || readers.load() != 0) ++violations;
                        ++value;
                        writers.fetch_sub(1);
                        rw.unlock();
                    }
                });
            for (int i = 0; i < r; ++i)
                ts.emplace_back([&] {
                    for (int j = 0; j < k; ++j) {
                        rw.lockShared();
                        readers.fetch_add(1);
                        if (writers.load() != 0) ++violations;
                        volatile long long seen = value;
                        (void)seen;
                        readers.fetch_sub(1);
                        rw.unlockShared();
                    }
                });
            for (auto& t : ts) t.join();
            std::cout << "value " << value << " violations " << violations.load() << '\n';
        } else if (scenario == "concurrent") {
            std::atomic<bool> firstIn{false}, secondIn{false}, release{false};
            std::thread r1([&] { rw.lockShared(); firstIn = true; spinUntil(release); rw.unlockShared(); });
            waitFor(firstIn);
            std::thread r2([&] { rw.lockShared(); secondIn = true; rw.unlockShared(); });
            bool together = waitFor(secondIn);
            release = true;
            r1.join();
            r2.join();
            std::cout << "concurrent readers: " << (together ? "yes" : "no") << '\n';
        } else if (scenario == "preference") {
            std::atomic<bool> r1In{false}, r1Release{false};
            std::mutex logM;
            std::vector<std::string> log;
            auto note = [&](const char* s) { std::lock_guard g(logM); log.push_back(s); };
            std::thread r1([&] { rw.lockShared(); r1In = true; spinUntil(r1Release); rw.unlockShared(); });
            waitFor(r1In);
            std::thread wr([&] { rw.lock(); note("writer"); rw.unlock(); });
            for (int i = 0; i < 2000 && rw.waitingWriters() == 0; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(1));
            std::thread r2([&] { rw.lockShared(); note("reader2"); rw.unlockShared(); });
            std::this_thread::sleep_for(std::chrono::milliseconds(50));   // give reader 2 time to (wrongly) get in
            r1Release = true;
            r1.join();
            wr.join();
            r2.join();
            std::cout << "order:";
            for (const auto& s : log) std::cout << ' ' << s;
            std::cout << '\n';
        }
    }
}
```

```cpp solution
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

class RWLock {
public:
    void lockShared() {
        std::unique_lock lock(m_);
        readersCv_.wait(lock, [&] { return !writing_ && waitingWriters_ == 0; });
        ++activeReaders_;
    }
    void unlockShared() {
        std::unique_lock lock(m_);
        if (--activeReaders_ == 0) {
            lock.unlock();
            writersCv_.notify_one();
        }
    }
    void lock() {
        std::unique_lock lock(m_);
        ++waitingWriters_;
        writersCv_.wait(lock, [&] { return !writing_ && activeReaders_ == 0; });
        --waitingWriters_;
        writing_ = true;
    }
    void unlock() {
        {
            std::lock_guard lock(m_);
            writing_ = false;
        }
        writersCv_.notify_one();     // a waiting writer goes first...
        readersCv_.notify_all();     // ...readers re-check (they still wait while writers are queued)
    }
    int waitingWriters() {
        std::lock_guard lock(m_);
        return waitingWriters_;
    }

private:
    std::mutex m_;
    std::condition_variable readersCv_, writersCv_;
    int activeReaders_ = 0;
    int waitingWriters_ = 0;
    bool writing_ = false;
};

bool waitFor(const std::atomic<bool>& flag) {
    for (int i = 0; i < 2000 && !flag.load(); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    return flag.load();
}
void spinUntil(const std::atomic<bool>& flag) {   // unbounded: main always sets these flags
    while (!flag.load()) std::this_thread::sleep_for(std::chrono::milliseconds(1));
}

int main() {
    std::string scenario;
    while (std::cin >> scenario) {
        RWLock rw;
        if (scenario == "stress") {
            int r, w, k;
            std::cin >> r >> w >> k;
            std::atomic<int> readers{0}, writers{0}, violations{0};
            long long value = 0;
            std::vector<std::thread> ts;
            for (int i = 0; i < w; ++i)
                ts.emplace_back([&] {
                    for (int j = 0; j < k; ++j) {
                        rw.lock();
                        if (writers.fetch_add(1) != 0 || readers.load() != 0) ++violations;
                        ++value;
                        writers.fetch_sub(1);
                        rw.unlock();
                    }
                });
            for (int i = 0; i < r; ++i)
                ts.emplace_back([&] {
                    for (int j = 0; j < k; ++j) {
                        rw.lockShared();
                        readers.fetch_add(1);
                        if (writers.load() != 0) ++violations;
                        volatile long long seen = value;
                        (void)seen;
                        readers.fetch_sub(1);
                        rw.unlockShared();
                    }
                });
            for (auto& t : ts) t.join();
            std::cout << "value " << value << " violations " << violations.load() << '\n';
        } else if (scenario == "concurrent") {
            std::atomic<bool> firstIn{false}, secondIn{false}, release{false};
            std::thread r1([&] { rw.lockShared(); firstIn = true; spinUntil(release); rw.unlockShared(); });
            waitFor(firstIn);
            std::thread r2([&] { rw.lockShared(); secondIn = true; rw.unlockShared(); });
            bool together = waitFor(secondIn);
            release = true;
            r1.join();
            r2.join();
            std::cout << "concurrent readers: " << (together ? "yes" : "no") << '\n';
        } else if (scenario == "preference") {
            std::atomic<bool> r1In{false}, r1Release{false};
            std::mutex logM;
            std::vector<std::string> log;
            auto note = [&](const char* s) { std::lock_guard g(logM); log.push_back(s); };
            std::thread r1([&] { rw.lockShared(); r1In = true; spinUntil(r1Release); rw.unlockShared(); });
            waitFor(r1In);
            std::thread wr([&] { rw.lock(); note("writer"); rw.unlock(); });
            for (int i = 0; i < 2000 && rw.waitingWriters() == 0; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(1));
            std::thread r2([&] { rw.lockShared(); note("reader2"); rw.unlockShared(); });
            std::this_thread::sleep_for(std::chrono::milliseconds(50));
            r1Release = true;
            r1.join();
            wr.join();
            r2.join();
            std::cout << "order:";
            for (const auto& s : log) std::cout << ' ' << s;
            std::cout << '\n';
        }
    }
}
```

```hint
State under one mutex: `activeReaders`, `waitingWriters`, `writing`. A reader may enter when nobody is
writing **and no writer is waiting**. A writer registers as waiting, then waits until nobody is writing and
there are no active readers.
```

```hint
When the last reader leaves, wake a writer. When a writer leaves, wake the next writer **and** all
readers: the readers' predicate keeps them waiting if another writer is queued.
```

```checks
must condition_variable :: Build it from a mutex and condition variables.
mustnot shared_mutex :: Don't use std::shared_mutex; implement the policy yourself.
```

```stdin
stress 4 2 2000
concurrent
preference
```

```expected
value 4000 violations 0
concurrent readers: yes
order: writer reader2
```

```stdin
stress 8 4 1500
stress 1 1 1
```

```expected
value 6000 violations 0
value 1 violations 0
```

```stdin
preference
stress 0 3 1000
concurrent
```

```expected hidden
order: writer reader2
value 3000 violations 0
concurrent readers: yes
```
:::
