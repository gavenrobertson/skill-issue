---
title: "Capstone: From Messy to Production Quality"
summary: A four-part project that takes a messy but working C-style log analyzer and turns it into production-quality C++ - validating input, modernizing and removing arbitrary limits behind identical output, restructuring for testability with a built-in table-driven self-test, and adding a JSON output feature safely.
---

This lesson is a project. You'll take a small program that **works** (on friendly input) and make it
something a team could ship and maintain, in the same order you would on the job:

1. **Make it robust**: validate untrusted input instead of silently miscounting.
2. **Modernize** it behind unchanged output, and remove its arbitrary limits.
3. **Make it testable**: separate computation from I/O and add a test harness.
4. **Add a feature** safely, now that the code is clean and tested.

Each part's starter is (a version of) the previous part's solution, so you can do them in order. Read the
whole specification once before you start.

## The program: an access-log report

The tool reads web server access log lines and prints a summary for an operator.

**Input:** lines `METHOD PATH STATUS MILLIS`, for example `GET /api/users 200 35`.

A line is **valid** if it has exactly four whitespace-separated fields, `METHOD` is `GET`, `POST`, `PUT` or
`DELETE`, `STATUS` is written with one to three digits and is between 100 and 599, and `MILLIS` is written
with one to nine digits. Lines that contain only whitespace (or nothing) are skipped silently. Any other
line prints `warning: line N: malformed` (lines numbered from 1, counting every input line) and is skipped.

**Report** (after all warnings):

```text
requests: 7
errors: 1 (14.3%)
p50: 35 ms
p95: 950 ms
top paths:
  /api/users 3
  /login 2
  /api/orders 1
```

- `requests`: the number of valid lines. If it's 0, the report is just `requests: 0`.
- `errors`: requests with status 500 or more, and their percentage with one decimal, computed as
  `tenths = (1000 * errors + requests / 2) / requests`, printed as `tenths / 10`, `.`, `tenths % 10`.
- `p50` and `p95`: **nearest-rank** percentiles of `MILLIS`: sort the values, `rank = (p * n + 99) / 100`
  (at least 1), and take the `rank`-th smallest value.
- `top paths`: the (up to) three most frequent paths, by count (highest first), then path (alphabetically),
  each line indented by two spaces.

## Why this order?

Validation comes first because it's a **behavior change** that the team agreed on (warnings for bad
lines); it deserves its own small, reviewable change. The modernization in part 2 is then a pure
refactoring, checked against the output of part 1 as a golden master (plus the removal of the limits,
which only changes behavior for inputs the old program couldn't handle). Part 3 makes the core logic
callable from tests; only then, in part 4, do we add a feature.

On a real team, you'd also put the program in CI (lesson 2) with the sanitizer jobs from module 5, add a
`--version` flag, and write a README with the input format.

:::quiz
In part 2 you rewrite the whole program. What gives you confidence that its behavior didn't change?

- [ ] The new code is shorter and uses modern C++
- [ ] It compiles without warnings
- [x] Running the old and the new version on the same varied inputs and comparing the outputs line by line (a golden master), before and after every step
- [ ] Reading the diff carefully

Only a comparison of behavior shows that behavior is unchanged. Modern style and clean compiles are good,
but they don't prove the output is identical.
:::

:::quiz
Why does the JSON feature come **after** the restructuring in part 3, not before?

- [ ] JSON can't be produced by C-style code
- [x] With computation separated from printing, JSON is just a second printer for the same `Report`, and the self-tests and golden outputs protect the existing behavior while you add it
- [ ] Features should always be added last in a project
- [ ] The order doesn't matter

"Make the change easy, then make the easy change": once `analyze()` returns a `Report`, the feature
touches only output code, and the risk of breaking the text report is small and checked.
:::

:::exercise Capstone 1: validate the input {medium}
The program below silently accepts lines it should reject: unknown methods, garbage like `200x`, negative
durations, extra fields. Add the validation and the warnings described in the specification. Keep the
rest of the program as it is for now (that's part 2): in this part, inputs have at most 50 valid requests,
at most 8 distinct paths, and paths shorter than 64 characters.

```cpp starter
#include <cstdio>
#include <cstdlib>
#include <cstring>

#define MAX_REQ 50
#define MAX_PATHS 8
#define PATH_LEN 64

int durations[MAX_REQ];
int n_req = 0;
int n_err = 0;
char paths[MAX_PATHS][PATH_LEN];
int path_counts[MAX_PATHS];
int n_paths = 0;

void add_path(const char* p) {
    for (int i = 0; i < n_paths; i++) {
        if (strcmp(paths[i], p) == 0) {
            path_counts[i]++;
            return;
        }
    }
    if (n_paths < MAX_PATHS) {
        strcpy(paths[n_paths], p);
        path_counts[n_paths] = 1;
        n_paths++;
    }
}

int cmp_int(const void* a, const void* b) {
    return *(const int*)a - *(const int*)b;
}

int pct(int p) {
    int rank = (p * n_req + 99) / 100;
    if (rank < 1) rank = 1;
    return durations[rank - 1];
}

int main() {
    char line[256];
    char method[16], path[PATH_LEN];
    int status, ms;
    while (fgets(line, sizeof line, stdin)) {
        if (sscanf(line, "%15s %63s %d %d", method, path, &status, &ms) != 4) continue;
        if (n_req >= MAX_REQ) continue;
        durations[n_req++] = ms;
        if (status >= 500) n_err++;
        add_path(path);
    }
    printf("requests: %d\n", n_req);
    if (n_req == 0) return 0;
    qsort(durations, n_req, sizeof(int), cmp_int);
    int tenths = (1000 * n_err + n_req / 2) / n_req;
    printf("errors: %d (%d.%d%%)\n", n_err, tenths / 10, tenths % 10);
    printf("p50: %d ms\n", pct(50));
    printf("p95: %d ms\n", pct(95));
    printf("top paths:\n");
    int used[MAX_PATHS] = {0};
    for (int k = 0; k < 3 && k < n_paths; k++) {
        int best = -1;
        for (int i = 0; i < n_paths; i++) {
            if (used[i]) continue;
            if (best == -1 || path_counts[i] > path_counts[best] ||
                (path_counts[i] == path_counts[best] && strcmp(paths[i], paths[best]) < 0))
                best = i;
        }
        used[best] = 1;
        printf("  %s %d\n", paths[best], path_counts[best]);
    }
    return 0;
}
```

```cpp solution
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#define MAX_REQ 50
#define MAX_PATHS 8
#define PATH_LEN 64

int durations[MAX_REQ];
int n_req = 0;
int n_err = 0;
char paths[MAX_PATHS][PATH_LEN];
int path_counts[MAX_PATHS];
int n_paths = 0;

void add_path(const char* p) {
    for (int i = 0; i < n_paths; i++) {
        if (strcmp(paths[i], p) == 0) {
            path_counts[i]++;
            return;
        }
    }
    if (n_paths < MAX_PATHS) {
        strcpy(paths[n_paths], p);
        path_counts[n_paths] = 1;
        n_paths++;
    }
}

int cmp_int(const void* a, const void* b) {
    return *(const int*)a - *(const int*)b;
}

int pct(int p) {
    int rank = (p * n_req + 99) / 100;
    if (rank < 1) rank = 1;
    return durations[rank - 1];
}

int all_digits(const char* s, int max_len) {
    int n = (int)strlen(s);
    if (n == 0 || n > max_len) return 0;
    for (int i = 0; i < n; i++)
        if (!isdigit((unsigned char)s[i])) return 0;
    return 1;
}

/* returns 1 if the line is a valid request, 0 if malformed, -1 if blank */
int parse_line(char* line, char* path, int* status, int* ms) {
    char* fields[5];
    int n = 0;
    for (char* tok = strtok(line, " \t\r\n"); tok != NULL; tok = strtok(NULL, " \t\r\n")) {
        if (n == 5) return 0;
        fields[n++] = tok;
    }
    if (n == 0) return -1;
    if (n != 4) return 0;
    if (strcmp(fields[0], "GET") != 0 && strcmp(fields[0], "POST") != 0 && strcmp(fields[0], "PUT") != 0 &&
        strcmp(fields[0], "DELETE") != 0)
        return 0;
    if (strlen(fields[1]) >= PATH_LEN) return 0;
    if (!all_digits(fields[2], 3) || !all_digits(fields[3], 9)) return 0;
    *status = atoi(fields[2]);
    if (*status < 100 || *status > 599) return 0;
    *ms = atoi(fields[3]);
    strcpy(path, fields[1]);
    return 1;
}

int main() {
    char line[256];
    char path[PATH_LEN];
    int status, ms;
    int line_no = 0;
    while (fgets(line, sizeof line, stdin)) {
        line_no++;
        int rc = parse_line(line, path, &status, &ms);
        if (rc == -1) continue;
        if (rc == 0) {
            printf("warning: line %d: malformed\n", line_no);
            continue;
        }
        if (n_req >= MAX_REQ) continue;
        durations[n_req++] = ms;
        if (status >= 500) n_err++;
        add_path(path);
    }
    printf("requests: %d\n", n_req);
    if (n_req == 0) return 0;
    qsort(durations, n_req, sizeof(int), cmp_int);
    int tenths = (1000 * n_err + n_req / 2) / n_req;
    printf("errors: %d (%d.%d%%)\n", n_err, tenths / 10, tenths % 10);
    printf("p50: %d ms\n", pct(50));
    printf("p95: %d ms\n", pct(95));
    printf("top paths:\n");
    int used[MAX_PATHS] = {0};
    for (int k = 0; k < 3 && k < n_paths; k++) {
        int best = -1;
        for (int i = 0; i < n_paths; i++) {
            if (used[i]) continue;
            if (best == -1 || path_counts[i] > path_counts[best] ||
                (path_counts[i] == path_counts[best] && strcmp(paths[i], paths[best]) < 0))
                best = i;
        }
        used[best] = 1;
        printf("  %s %d\n", paths[best], path_counts[best]);
    }
    return 0;
}
```

```hint
`sscanf` happily reads `200` out of `200x` and accepts a fifth field. Split the line into tokens yourself
(`strtok` in this C-style code, or a `std::istringstream`) and check each one: exactly four tokens, a known
method, digits only for the numbers.
```

```hint
Count **every** line for the line numbers, including blank and malformed ones; only skip blank lines
silently.
```

```stdin
GET /api/users 200 35
GET /api/users 200 41
POST /login 401 12
GET /api/orders 503 950
GET /api/users 200 38
POST /login 200 15
DELETE /api/orders/7 204 22
```

```expected
requests: 7
errors: 1 (14.3%)
p50: 35 ms
p95: 950 ms
top paths:
  /api/users 3
  /login 2
  /api/orders 1
```

```stdin
GET /a 200 10
FETCH /a 200 10
GET /a 200x 10
GET /a 200 -5
GET /b 200 5 extra

PUT /b 99 3
POST /b 600 3
GET /c 500 1234567890
GET /c 500 20
GET
```

```expected
warning: line 2: malformed
warning: line 3: malformed
warning: line 4: malformed
warning: line 5: malformed
warning: line 7: malformed
warning: line 8: malformed
warning: line 9: malformed
warning: line 11: malformed
requests: 2
errors: 1 (50.0%)
p50: 10 ms
p95: 20 ms
top paths:
  /a 1
  /c 1
```

```stdin
GET /x 200 5

POST /x 201 7
GET /y 404 3
```

```expected hidden
requests: 3
errors: 0 (0.0%)
p50: 5 ms
p95: 7 ms
top paths:
  /x 2
  /y 1
```

```stdin
get /a 200 5
GET /a 2000 5
GET /a 200 0
GET /b 599 1
```

```expected hidden
warning: line 1: malformed
warning: line 2: malformed
requests: 2
errors: 1 (50.0%)
p50: 0 ms
p95: 1 ms
top paths:
  /a 1
  /b 1
```
:::

:::exercise Capstone 2: modernize and remove the limits {medium}
Now rewrite the program in modern C++ **without changing its output**, and remove the arbitrary limits: any
number of requests, any number of distinct paths, paths of any length. Use your part 1 output as a golden
master: run both versions on the same inputs and compare.

```cpp starter
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#define MAX_REQ 50
#define MAX_PATHS 8
#define PATH_LEN 64

int durations[MAX_REQ];
int n_req = 0;
int n_err = 0;
char paths[MAX_PATHS][PATH_LEN];
int path_counts[MAX_PATHS];
int n_paths = 0;

void add_path(const char* p) {
    for (int i = 0; i < n_paths; i++) {
        if (strcmp(paths[i], p) == 0) {
            path_counts[i]++;
            return;
        }
    }
    if (n_paths < MAX_PATHS) {
        strcpy(paths[n_paths], p);
        path_counts[n_paths] = 1;
        n_paths++;
    }
}

int cmp_int(const void* a, const void* b) {
    return *(const int*)a - *(const int*)b;
}

int pct(int p) {
    int rank = (p * n_req + 99) / 100;
    if (rank < 1) rank = 1;
    return durations[rank - 1];
}

int all_digits(const char* s, int max_len) {
    int n = (int)strlen(s);
    if (n == 0 || n > max_len) return 0;
    for (int i = 0; i < n; i++)
        if (!isdigit((unsigned char)s[i])) return 0;
    return 1;
}

/* returns 1 if the line is a valid request, 0 if malformed, -1 if blank */
int parse_line(char* line, char* path, int* status, int* ms) {
    char* fields[5];
    int n = 0;
    for (char* tok = strtok(line, " \t\r\n"); tok != NULL; tok = strtok(NULL, " \t\r\n")) {
        if (n == 5) return 0;
        fields[n++] = tok;
    }
    if (n == 0) return -1;
    if (n != 4) return 0;
    if (strcmp(fields[0], "GET") != 0 && strcmp(fields[0], "POST") != 0 && strcmp(fields[0], "PUT") != 0 &&
        strcmp(fields[0], "DELETE") != 0)
        return 0;
    if (strlen(fields[1]) >= PATH_LEN) return 0;
    if (!all_digits(fields[2], 3) || !all_digits(fields[3], 9)) return 0;
    *status = atoi(fields[2]);
    if (*status < 100 || *status > 599) return 0;
    *ms = atoi(fields[3]);
    strcpy(path, fields[1]);
    return 1;
}

int main() {
    char line[256];
    char path[PATH_LEN];
    int status, ms;
    int line_no = 0;
    while (fgets(line, sizeof line, stdin)) {
        line_no++;
        int rc = parse_line(line, path, &status, &ms);
        if (rc == -1) continue;
        if (rc == 0) {
            printf("warning: line %d: malformed\n", line_no);
            continue;
        }
        if (n_req >= MAX_REQ) continue;
        durations[n_req++] = ms;
        if (status >= 500) n_err++;
        add_path(path);
    }
    printf("requests: %d\n", n_req);
    if (n_req == 0) return 0;
    qsort(durations, n_req, sizeof(int), cmp_int);
    int tenths = (1000 * n_err + n_req / 2) / n_req;
    printf("errors: %d (%d.%d%%)\n", n_err, tenths / 10, tenths % 10);
    printf("p50: %d ms\n", pct(50));
    printf("p95: %d ms\n", pct(95));
    printf("top paths:\n");
    int used[MAX_PATHS] = {0};
    for (int k = 0; k < 3 && k < n_paths; k++) {
        int best = -1;
        for (int i = 0; i < n_paths; i++) {
            if (used[i]) continue;
            if (best == -1 || path_counts[i] > path_counts[best] ||
                (path_counts[i] == path_counts[best] && strcmp(paths[i], paths[best]) < 0))
                best = i;
        }
        used[best] = 1;
        printf("  %s %d\n", paths[best], path_counts[best]);
    }
    return 0;
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <cctype>
#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <vector>

struct Request {
    std::string method;
    std::string path;
    int status;
    long long millis;
};

bool allDigits(std::string_view s, std::size_t maxLength) {
    return !s.empty() && s.size() <= maxLength &&
           std::ranges::all_of(s, [](unsigned char c) { return std::isdigit(c) != 0; });
}

std::optional<Request> parseLine(const std::string& line) {
    std::istringstream in(line);
    std::vector<std::string> fields;
    for (std::string field; in >> field;) fields.push_back(field);
    if (fields.size() != 4) return std::nullopt;
    constexpr std::array<std::string_view, 4> methods{"GET", "POST", "PUT", "DELETE"};
    if (std::ranges::find(methods, fields[0]) == methods.end()) return std::nullopt;
    if (!allDigits(fields[2], 3) || !allDigits(fields[3], 9)) return std::nullopt;
    int status = std::stoi(fields[2]);
    if (status < 100 || status > 599) return std::nullopt;
    return Request{fields[0], fields[1], status, std::stoll(fields[3])};
}

long long percentile(const std::vector<long long>& sorted, long long p) {
    long long n = static_cast<long long>(sorted.size());
    long long rank = std::max(1LL, (p * n + 99) / 100);
    return sorted[static_cast<std::size_t>(rank - 1)];
}

int main() {
    std::vector<Request> requests;
    std::string line;
    for (int lineNo = 1; std::getline(std::cin, line); ++lineNo) {
        if (line.find_first_not_of(" \t\r") == std::string::npos) continue;
        if (auto r = parseLine(line)) requests.push_back(*r);
        else std::cout << "warning: line " << lineNo << ": malformed\n";
    }

    std::cout << "requests: " << requests.size() << '\n';
    if (requests.empty()) return 0;

    std::vector<long long> durations;
    std::map<std::string, std::size_t> pathCounts;
    std::size_t errors = 0;
    for (const auto& r : requests) {
        durations.push_back(r.millis);
        ++pathCounts[r.path];
        if (r.status >= 500) ++errors;
    }
    std::ranges::sort(durations);
    std::size_t n = requests.size();
    std::size_t tenths = (1000 * errors + n / 2) / n;
    std::cout << "errors: " << errors << " (" << tenths / 10 << '.' << tenths % 10 << "%)\n";
    std::cout << "p50: " << percentile(durations, 50) << " ms\n";
    std::cout << "p95: " << percentile(durations, 95) << " ms\n";

    std::vector<std::pair<std::string, std::size_t>> paths(pathCounts.begin(), pathCounts.end());
    std::ranges::stable_sort(paths, [](const auto& a, const auto& b) { return a.second > b.second; });
    std::cout << "top paths:\n";
    for (std::size_t i = 0; i < paths.size() && i < 3; ++i)
        std::cout << "  " << paths[i].first << ' ' << paths[i].second << '\n';
}
```

```hint
Replace the global arrays with a `std::vector` of parsed requests and a `std::map<std::string, std::size_t>`
of path counts. The map is already sorted by path, so a `std::stable_sort` by count gives the required
order for the top paths.
```

```hint
Parse each line with a `std::istringstream` into a vector of fields; check digits with
`std::all_of`/`std::isdigit` before converting with `std::stoi`/`std::stoll`.
```

```stdin
GET /api/users 200 35
GET /api/users 200 41
POST /login 401 12
GET /api/orders 503 950
GET /api/users 200 38
POST /login 200 15
DELETE /api/orders/7 204 22
```

```expected
requests: 7
errors: 1 (14.3%)
p50: 35 ms
p95: 950 ms
top paths:
  /api/users 3
  /login 2
  /api/orders 1
```

```stdin
GET /a-really-long-path/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx 500 0
GET /p1 200 37
GET /p2 200 74
GET /p3 200 10
GET /p4 200 47
GET /p5 200 84
GET /p6 200 20
GET /a-really-long-path/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx 200 57
GET /p8 200 94
GET /p9 500 30
GET /p0 200 67
GET /p1 200 3
GET /p2 200 40
GET /p3 200 77
GET /a-really-long-path/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx 200 13
GET /p5 200 50
GET /p6 200 87
GET /p7 200 23
GET /p8 500 60
GET /p9 200 97
GET /p0 200 33
GET /a-really-long-path/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx 200 70
GET /p2 200 6
GET /p3 200 43
GET /p4 200 80
GET /p5 200 16
GET /p6 200 53
GET /p7 500 90
GET /a-really-long-path/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx 200 26
GET /p9 200 63
GET /p0 200 100
GET /p1 200 36
GET /p2 200 73
GET /p3 200 9
GET /p4 200 46
GET /a-really-long-path/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx 200 83
GET /p6 500 19
GET /p7 200 56
GET /p8 200 93
GET /p9 200 29
GET /p0 200 66
GET /p1 200 2
GET /a-really-long-path/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx 200 39
GET /p3 200 76
GET /p4 200 12
GET /p5 500 49
GET /p6 200 86
GET /p7 200 22
GET /p8 200 59
GET /a-really-long-path/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx 200 96
GET /p0 200 32
GET /p1 200 69
GET /p2 200 5
GET /p3 200 42
GET /p4 500 79
GET /p5 200 15
GET /a-really-long-path/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx 200 52
GET /p7 200 89
GET /p8 200 25
GET /p9 200 62
```

```expected
requests: 60
errors: 7 (11.7%)
p50: 49 ms
p95: 94 ms
top paths:
  /a-really-long-path/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx 9
  /p3 6
  /p0 5
```

```stdin
GET /1 200 1
GET /2 200 2
GET /3 200 3
GET /4 200 4
GET /5 200 5
GET /6 200 6
GET /7 200 7
GET /8 200 8
GET /9 500 9
GET /9 500 10
GET /an/extremely/long/path/that/is/definitely/longer/than/sixty/four/characters 200 11
```

```expected hidden
requests: 11
errors: 2 (18.2%)
p50: 6 ms
p95: 11 ms
top paths:
  /9 2
  /1 1
  /2 1
```

```stdin
GET /a 200 10
FETCH /a 200 10
GET /a 200x 10
GET /a 200 -5
GET /b 200 5 extra

PUT /b 99 3
POST /b 600 3
GET /c 500 1234567890
GET /c 500 20
GET
```

```expected hidden
warning: line 2: malformed
warning: line 3: malformed
warning: line 4: malformed
warning: line 5: malformed
warning: line 7: malformed
warning: line 8: malformed
warning: line 9: malformed
warning: line 11: malformed
requests: 2
errors: 1 (50.0%)
p50: 10 ms
p95: 20 ms
top paths:
  /a 1
  /c 1
```

```checks
mustnot \b(malloc|calloc|realloc|free|memcpy)\s*\( :: Use containers instead of manual memory management.
mustnot \b(strcpy|strncpy|strcmp|strcat|strlen|strtok|sprintf)\b :: Use std::string instead of the C string functions.
mustnot \b(scanf|sscanf|printf|fgets|atoi)\b :: Use streams and checked conversions instead of the C I/O functions.
mustnot \bqsort\b :: Use std::sort or std::ranges::sort.
mustnot #\s*define :: Replace the macros: there are no limits any more, and constants are constexpr.
mustnot \bNULL\b :: Use nullptr.
mustnot \(\s*(const\s+)?(unsigned\s+)?(int|long|double|char|float)\s*\*?\s*\) :: No C-style casts.
mustnot \bchar\s+\w+\s*\[ :: No fixed-size char buffers.
must std::vector :: Store the requests in a std::vector (no fixed limits).
```
:::

:::exercise Capstone 3: make it testable {hard}
The logic is still tangled with input and output, so it can only be tested end to end. Restructure the
program around pure functions, and add a built-in, table-driven **self-test mode**.

**Structure** (checked): a `struct Request` for a parsed line, `parseLine` returning
`std::optional<Request>`, a `percentile` function, a `struct Report` with the computed results, and a
function `Report analyze(const std::vector<Request>&)`. Printing the report is a separate function.

**Self-test mode:** if the **first** input line is exactly `selftest`, every following non-empty line is a
test case `KIND ARGS = EXPECTED` (split at the **last** ` = `), and no report is printed:

| Kind | Arguments | Actual result |
| --- | --- | --- |
| `percentile P V1 V2 ...` | `P`, then at least one value | the nearest-rank `P`-th percentile of the values (as a number) |
| `parse TEXT` | `TEXT` is everything after `parse ` (one space) | `valid` or `invalid` according to the validation rules |
| `errors S1 S2 ...` | at least one status | the error percentage, as `X.Y` (no `%`) |

For each case print `PASS: LINE` if the actual result equals `EXPECTED`, `FAIL: LINE (got ACTUAL)` if not,
or `ERROR: LINE` if the line has no ` = `, an unknown kind, or too few arguments (counts as failed). Finally
print `P passed, F failed`. Without `selftest`, the program behaves exactly as in part 2.

```cpp starter
#include <algorithm>
#include <array>
#include <cctype>
#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <vector>

struct Request {
    std::string method;
    std::string path;
    int status;
    long long millis;
};

bool allDigits(std::string_view s, std::size_t maxLength) {
    return !s.empty() && s.size() <= maxLength &&
           std::ranges::all_of(s, [](unsigned char c) { return std::isdigit(c) != 0; });
}

std::optional<Request> parseLine(const std::string& line) {
    std::istringstream in(line);
    std::vector<std::string> fields;
    for (std::string field; in >> field;) fields.push_back(field);
    if (fields.size() != 4) return std::nullopt;
    constexpr std::array<std::string_view, 4> methods{"GET", "POST", "PUT", "DELETE"};
    if (std::ranges::find(methods, fields[0]) == methods.end()) return std::nullopt;
    if (!allDigits(fields[2], 3) || !allDigits(fields[3], 9)) return std::nullopt;
    int status = std::stoi(fields[2]);
    if (status < 100 || status > 599) return std::nullopt;
    return Request{fields[0], fields[1], status, std::stoll(fields[3])};
}

long long percentile(const std::vector<long long>& sorted, long long p) {
    long long n = static_cast<long long>(sorted.size());
    long long rank = std::max(1LL, (p * n + 99) / 100);
    return sorted[static_cast<std::size_t>(rank - 1)];
}

int main() {
    std::vector<Request> requests;
    std::string line;
    for (int lineNo = 1; std::getline(std::cin, line); ++lineNo) {
        if (line.find_first_not_of(" \t\r") == std::string::npos) continue;
        if (auto r = parseLine(line)) requests.push_back(*r);
        else std::cout << "warning: line " << lineNo << ": malformed\n";
    }

    std::cout << "requests: " << requests.size() << '\n';
    if (requests.empty()) return 0;

    std::vector<long long> durations;
    std::map<std::string, std::size_t> pathCounts;
    std::size_t errors = 0;
    for (const auto& r : requests) {
        durations.push_back(r.millis);
        ++pathCounts[r.path];
        if (r.status >= 500) ++errors;
    }
    std::ranges::sort(durations);
    std::size_t n = requests.size();
    std::size_t tenths = (1000 * errors + n / 2) / n;
    std::cout << "errors: " << errors << " (" << tenths / 10 << '.' << tenths % 10 << "%)\n";
    std::cout << "p50: " << percentile(durations, 50) << " ms\n";
    std::cout << "p95: " << percentile(durations, 95) << " ms\n";

    std::vector<std::pair<std::string, std::size_t>> paths(pathCounts.begin(), pathCounts.end());
    std::ranges::stable_sort(paths, [](const auto& a, const auto& b) { return a.second > b.second; });
    std::cout << "top paths:\n";
    for (std::size_t i = 0; i < paths.size() && i < 3; ++i)
        std::cout << "  " << paths[i].first << ' ' << paths[i].second << '\n';
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <cctype>
#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

struct Request {
    std::string method;
    std::string path;
    int status;
    long long millis;
};

struct Report {
    std::size_t requests = 0;
    std::size_t errors = 0;
    long long p50 = 0;
    long long p95 = 0;
    std::vector<std::pair<std::string, std::size_t>> topPaths;
};

bool allDigits(std::string_view s, std::size_t maxLength) {
    return !s.empty() && s.size() <= maxLength &&
           std::ranges::all_of(s, [](unsigned char c) { return std::isdigit(c) != 0; });
}

std::optional<Request> parseLine(const std::string& line) {
    std::istringstream in(line);
    std::vector<std::string> fields;
    for (std::string field; in >> field;) fields.push_back(field);
    if (fields.size() != 4) return std::nullopt;
    constexpr std::array<std::string_view, 4> methods{"GET", "POST", "PUT", "DELETE"};
    if (std::ranges::find(methods, fields[0]) == methods.end()) return std::nullopt;
    if (!allDigits(fields[2], 3) || !allDigits(fields[3], 9)) return std::nullopt;
    int status = std::stoi(fields[2]);
    if (status < 100 || status > 599) return std::nullopt;
    return Request{fields[0], fields[1], status, std::stoll(fields[3])};
}

// Nearest-rank percentile. Precondition: !values.empty().
long long percentile(std::vector<long long> values, long long p) {
    std::ranges::sort(values);
    long long n = static_cast<long long>(values.size());
    long long rank = std::max(1LL, (p * n + 99) / 100);
    return values[static_cast<std::size_t>(rank - 1)];
}

// "X.Y": errors as a percentage of total, rounded to tenths. Precondition: total > 0.
std::string errorRate(std::size_t errors, std::size_t total) {
    std::size_t tenths = (1000 * errors + total / 2) / total;
    return std::to_string(tenths / 10) + '.' + std::to_string(tenths % 10);
}

Report analyze(const std::vector<Request>& requests) {
    Report report;
    report.requests = requests.size();
    if (requests.empty()) return report;
    std::vector<long long> durations;
    std::map<std::string, std::size_t> pathCounts;
    for (const auto& r : requests) {
        durations.push_back(r.millis);
        ++pathCounts[r.path];
        if (r.status >= 500) ++report.errors;
    }
    report.p50 = percentile(durations, 50);
    report.p95 = percentile(durations, 95);
    std::vector<std::pair<std::string, std::size_t>> paths(pathCounts.begin(), pathCounts.end());
    std::ranges::stable_sort(paths, [](const auto& a, const auto& b) { return a.second > b.second; });
    if (paths.size() > 3) paths.resize(3);
    report.topPaths = paths;
    return report;
}

void printText(const Report& r, std::ostream& out) {
    out << "requests: " << r.requests << '\n';
    if (r.requests == 0) return;
    out << "errors: " << r.errors << " (" << errorRate(r.errors, r.requests) << "%)\n";
    out << "p50: " << r.p50 << " ms\n";
    out << "p95: " << r.p95 << " ms\n";
    out << "top paths:\n";
    for (const auto& [path, count] : r.topPaths) out << "  " << path << ' ' << count << '\n';
}

// One self-test case: "KIND ARGS = EXPECTED". Returns the actual result, or nullopt if the case is malformed.
std::optional<std::string> runCase(const std::string& line) {
    std::size_t eq = line.rfind(" = ");
    if (eq == std::string::npos) return std::nullopt;
    std::string left = line.substr(0, eq);
    std::istringstream in(left);
    std::string kind;
    in >> kind;
    if (kind == "parse") {
        std::string text = left.size() > 6 ? left.substr(6) : "";
        return parseLine(text) ? "valid" : "invalid";
    }
    std::vector<long long> numbers;
    for (long long x; in >> x;) numbers.push_back(x);
    if (kind == "percentile" && numbers.size() >= 2) {
        long long p = numbers.front();
        numbers.erase(numbers.begin());
        return std::to_string(percentile(numbers, p));
    }
    if (kind == "errors" && !numbers.empty()) {
        std::size_t errors = static_cast<std::size_t>(std::ranges::count_if(numbers, [](long long s) { return s >= 500; }));
        return errorRate(errors, numbers.size());
    }
    return std::nullopt;
}

void selfTest(std::istream& in, std::ostream& out) {
    int passed = 0, failed = 0;
    std::string line;
    while (std::getline(in, line)) {
        if (line.empty()) continue;
        auto got = runCase(line);
        if (!got) {
            out << "ERROR: " << line << '\n';
            ++failed;
            continue;
        }
        std::string expected = line.substr(line.rfind(" = ") + 3);
        if (*got == expected) {
            out << "PASS: " << line << '\n';
            ++passed;
        } else {
            out << "FAIL: " << line << " (got " << *got << ")\n";
            ++failed;
        }
    }
    out << passed << " passed, " << failed << " failed\n";
}

int main() {
    std::vector<Request> requests;
    std::string line;
    for (int lineNo = 1; std::getline(std::cin, line); ++lineNo) {
        if (lineNo == 1 && line == "selftest") {
            selfTest(std::cin, std::cout);
            return 0;
        }
        if (line.find_first_not_of(" \t\r") == std::string::npos) continue;
        if (auto r = parseLine(line)) requests.push_back(*r);
        else std::cout << "warning: line " << lineNo << ": malformed\n";
    }
    printText(analyze(requests), std::cout);
}
```

```hint
Once `parseLine`, `percentile` and the error-rate formatting are plain functions, each test case is a
few lines: parse the arguments, call the function, compare the result as a string.
```

```hint
Split each case at `line.rfind(" = ")`. For `percentile` and `errors`, read the numbers with an
`std::istringstream`; for `parse`, take the text after `"parse "` verbatim (it may contain several spaces).
```

```stdin
selftest
percentile 50 5 1 4 2 3 = 3
percentile 95 10 20 30 = 30
percentile 50 10 20 = 10
parse GET /a 200 5 = valid
parse FETCH /a 200 5 = invalid
parse GET /a 200 -5 = valid
errors 200 500 503 = 66.7
errors 200 = 0.0
```

```expected
PASS: percentile 50 5 1 4 2 3 = 3
PASS: percentile 95 10 20 30 = 30
PASS: percentile 50 10 20 = 10
PASS: parse GET /a 200 5 = valid
PASS: parse FETCH /a 200 5 = invalid
FAIL: parse GET /a 200 -5 = valid (got invalid)
PASS: errors 200 500 503 = 66.7
PASS: errors 200 = 0.0
7 passed, 1 failed
```

```stdin
GET /api/users 200 35
GET /api/users 200 41
POST /login 401 12
GET /api/orders 503 950
GET /api/users 200 38
POST /login 200 15
DELETE /api/orders/7 204 22
```

```expected
requests: 7
errors: 1 (14.3%)
p50: 35 ms
p95: 950 ms
top paths:
  /api/users 3
  /login 2
  /api/orders 1
```

```stdin
selftest
percentile 1 7 = 7
percentile 100 3 1 2 = 3
errors 500 = 100.0
parse POST /x 599 0 = valid
parse POST /x 600 0 = valid
parse  = invalid
median 1 2 3 = 2
percentile 50 = 1
```

```expected hidden
PASS: percentile 1 7 = 7
PASS: percentile 100 3 1 2 = 3
PASS: errors 500 = 100.0
PASS: parse POST /x 599 0 = valid
FAIL: parse POST /x 600 0 = valid (got invalid)
PASS: parse  = invalid
ERROR: median 1 2 3 = 2
ERROR: percentile 50 = 1
5 passed, 3 failed
```

```stdin
selftest
percentile 95 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 = 19
percentile 90 1 2 3 4 5 6 7 8 9 10 = 9
parse DELETE /a/b 100 999999999 = valid
parse DELETE /a/b 100 1000000000 = valid
parse GET  /a  200  5 = valid
errors 499 500 = 50.0
errors 1 2 3 = 33.3
no equals sign here
```

```expected hidden
PASS: percentile 95 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 = 19
PASS: percentile 90 1 2 3 4 5 6 7 8 9 10 = 9
PASS: parse DELETE /a/b 100 999999999 = valid
FAIL: parse DELETE /a/b 100 1000000000 = valid (got invalid)
PASS: parse GET  /a  200  5 = valid
PASS: errors 499 500 = 50.0
FAIL: errors 1 2 3 = 33.3 (got 0.0)
ERROR: no equals sign here
5 passed, 3 failed
```

```checks
must \bstruct\s+Request\b :: Keep a struct Request for one parsed line.
must \bstruct\s+Report\b :: Compute the results into a struct Report.
must \bReport\s+analyze\s*\( :: Separate the computation into a function Report analyze(...).
must \bparseLine\s*\( :: Keep parsing in a function parseLine.
must \bpercentile\s*\( :: Keep the percentile computation in a function percentile.
```
:::

:::exercise Capstone 4: add JSON output {hard}
Operators want to feed the report into their dashboards. Add a JSON output mode, without breaking anything
that exists (text output, warnings, self-test).

**Format selection:** if the first input line is exactly `format json` or `format text`, it selects the
output format and is not a log line (it still counts as line 1 for warning line numbers). Otherwise the
format is text. `selftest` works as before.

**JSON output:** warnings are printed first, as before; then the report as **one line**, with keys in
exactly this order and no spaces:

```text
{"requests":3,"errors":2,"error_rate":66.7,"p50":200,"p95":300,"top_paths":[{"path":"/a","count":2},{"path":"/b","count":1}]}
```

`error_rate` is the `X.Y` percentage (`0.0` when there are no requests); with no requests, `p50` and `p95`
are `null` and `top_paths` is `[]`. In path strings, `"` and `\` are escaped with a backslash.

```cpp starter
#include <algorithm>
#include <array>
#include <cctype>
#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

struct Request {
    std::string method;
    std::string path;
    int status;
    long long millis;
};

struct Report {
    std::size_t requests = 0;
    std::size_t errors = 0;
    long long p50 = 0;
    long long p95 = 0;
    std::vector<std::pair<std::string, std::size_t>> topPaths;
};

bool allDigits(std::string_view s, std::size_t maxLength) {
    return !s.empty() && s.size() <= maxLength &&
           std::ranges::all_of(s, [](unsigned char c) { return std::isdigit(c) != 0; });
}

std::optional<Request> parseLine(const std::string& line) {
    std::istringstream in(line);
    std::vector<std::string> fields;
    for (std::string field; in >> field;) fields.push_back(field);
    if (fields.size() != 4) return std::nullopt;
    constexpr std::array<std::string_view, 4> methods{"GET", "POST", "PUT", "DELETE"};
    if (std::ranges::find(methods, fields[0]) == methods.end()) return std::nullopt;
    if (!allDigits(fields[2], 3) || !allDigits(fields[3], 9)) return std::nullopt;
    int status = std::stoi(fields[2]);
    if (status < 100 || status > 599) return std::nullopt;
    return Request{fields[0], fields[1], status, std::stoll(fields[3])};
}

// Nearest-rank percentile. Precondition: !values.empty().
long long percentile(std::vector<long long> values, long long p) {
    std::ranges::sort(values);
    long long n = static_cast<long long>(values.size());
    long long rank = std::max(1LL, (p * n + 99) / 100);
    return values[static_cast<std::size_t>(rank - 1)];
}

// "X.Y": errors as a percentage of total, rounded to tenths. Precondition: total > 0.
std::string errorRate(std::size_t errors, std::size_t total) {
    std::size_t tenths = (1000 * errors + total / 2) / total;
    return std::to_string(tenths / 10) + '.' + std::to_string(tenths % 10);
}

Report analyze(const std::vector<Request>& requests) {
    Report report;
    report.requests = requests.size();
    if (requests.empty()) return report;
    std::vector<long long> durations;
    std::map<std::string, std::size_t> pathCounts;
    for (const auto& r : requests) {
        durations.push_back(r.millis);
        ++pathCounts[r.path];
        if (r.status >= 500) ++report.errors;
    }
    report.p50 = percentile(durations, 50);
    report.p95 = percentile(durations, 95);
    std::vector<std::pair<std::string, std::size_t>> paths(pathCounts.begin(), pathCounts.end());
    std::ranges::stable_sort(paths, [](const auto& a, const auto& b) { return a.second > b.second; });
    if (paths.size() > 3) paths.resize(3);
    report.topPaths = paths;
    return report;
}

void printText(const Report& r, std::ostream& out) {
    out << "requests: " << r.requests << '\n';
    if (r.requests == 0) return;
    out << "errors: " << r.errors << " (" << errorRate(r.errors, r.requests) << "%)\n";
    out << "p50: " << r.p50 << " ms\n";
    out << "p95: " << r.p95 << " ms\n";
    out << "top paths:\n";
    for (const auto& [path, count] : r.topPaths) out << "  " << path << ' ' << count << '\n';
}

// One self-test case: "KIND ARGS = EXPECTED". Returns the actual result, or nullopt if the case is malformed.
std::optional<std::string> runCase(const std::string& line) {
    std::size_t eq = line.rfind(" = ");
    if (eq == std::string::npos) return std::nullopt;
    std::string left = line.substr(0, eq);
    std::istringstream in(left);
    std::string kind;
    in >> kind;
    if (kind == "parse") {
        std::string text = left.size() > 6 ? left.substr(6) : "";
        return parseLine(text) ? "valid" : "invalid";
    }
    std::vector<long long> numbers;
    for (long long x; in >> x;) numbers.push_back(x);
    if (kind == "percentile" && numbers.size() >= 2) {
        long long p = numbers.front();
        numbers.erase(numbers.begin());
        return std::to_string(percentile(numbers, p));
    }
    if (kind == "errors" && !numbers.empty()) {
        std::size_t errors = static_cast<std::size_t>(std::ranges::count_if(numbers, [](long long s) { return s >= 500; }));
        return errorRate(errors, numbers.size());
    }
    return std::nullopt;
}

void selfTest(std::istream& in, std::ostream& out) {
    int passed = 0, failed = 0;
    std::string line;
    while (std::getline(in, line)) {
        if (line.empty()) continue;
        auto got = runCase(line);
        if (!got) {
            out << "ERROR: " << line << '\n';
            ++failed;
            continue;
        }
        std::string expected = line.substr(line.rfind(" = ") + 3);
        if (*got == expected) {
            out << "PASS: " << line << '\n';
            ++passed;
        } else {
            out << "FAIL: " << line << " (got " << *got << ")\n";
            ++failed;
        }
    }
    out << passed << " passed, " << failed << " failed\n";
}

int main() {
    std::vector<Request> requests;
    std::string line;
    for (int lineNo = 1; std::getline(std::cin, line); ++lineNo) {
        if (lineNo == 1 && line == "selftest") {
            selfTest(std::cin, std::cout);
            return 0;
        }
        if (line.find_first_not_of(" \t\r") == std::string::npos) continue;
        if (auto r = parseLine(line)) requests.push_back(*r);
        else std::cout << "warning: line " << lineNo << ": malformed\n";
    }
    printText(analyze(requests), std::cout);
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <cctype>
#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

struct Request {
    std::string method;
    std::string path;
    int status;
    long long millis;
};

struct Report {
    std::size_t requests = 0;
    std::size_t errors = 0;
    long long p50 = 0;
    long long p95 = 0;
    std::vector<std::pair<std::string, std::size_t>> topPaths;
};

enum class Format { Text, Json };

bool allDigits(std::string_view s, std::size_t maxLength) {
    return !s.empty() && s.size() <= maxLength &&
           std::ranges::all_of(s, [](unsigned char c) { return std::isdigit(c) != 0; });
}

std::optional<Request> parseLine(const std::string& line) {
    std::istringstream in(line);
    std::vector<std::string> fields;
    for (std::string field; in >> field;) fields.push_back(field);
    if (fields.size() != 4) return std::nullopt;
    constexpr std::array<std::string_view, 4> methods{"GET", "POST", "PUT", "DELETE"};
    if (std::ranges::find(methods, fields[0]) == methods.end()) return std::nullopt;
    if (!allDigits(fields[2], 3) || !allDigits(fields[3], 9)) return std::nullopt;
    int status = std::stoi(fields[2]);
    if (status < 100 || status > 599) return std::nullopt;
    return Request{fields[0], fields[1], status, std::stoll(fields[3])};
}

// Nearest-rank percentile. Precondition: !values.empty().
long long percentile(std::vector<long long> values, long long p) {
    std::ranges::sort(values);
    long long n = static_cast<long long>(values.size());
    long long rank = std::max(1LL, (p * n + 99) / 100);
    return values[static_cast<std::size_t>(rank - 1)];
}

// "X.Y": errors as a percentage of total, rounded to tenths; "0.0" when total is 0.
std::string errorRate(std::size_t errors, std::size_t total) {
    if (total == 0) return "0.0";
    std::size_t tenths = (1000 * errors + total / 2) / total;
    return std::to_string(tenths / 10) + '.' + std::to_string(tenths % 10);
}

Report analyze(const std::vector<Request>& requests) {
    Report report;
    report.requests = requests.size();
    if (requests.empty()) return report;
    std::vector<long long> durations;
    std::map<std::string, std::size_t> pathCounts;
    for (const auto& r : requests) {
        durations.push_back(r.millis);
        ++pathCounts[r.path];
        if (r.status >= 500) ++report.errors;
    }
    report.p50 = percentile(durations, 50);
    report.p95 = percentile(durations, 95);
    std::vector<std::pair<std::string, std::size_t>> paths(pathCounts.begin(), pathCounts.end());
    std::ranges::stable_sort(paths, [](const auto& a, const auto& b) { return a.second > b.second; });
    if (paths.size() > 3) paths.resize(3);
    report.topPaths = paths;
    return report;
}

void printText(const Report& r, std::ostream& out) {
    out << "requests: " << r.requests << '\n';
    if (r.requests == 0) return;
    out << "errors: " << r.errors << " (" << errorRate(r.errors, r.requests) << "%)\n";
    out << "p50: " << r.p50 << " ms\n";
    out << "p95: " << r.p95 << " ms\n";
    out << "top paths:\n";
    for (const auto& [path, count] : r.topPaths) out << "  " << path << ' ' << count << '\n';
}

std::string jsonString(std::string_view s) {
    std::string out = "\"";
    for (char c : s) {
        if (c == '"' || c == '\\') out += '\\';
        out += c;
    }
    return out + '"';
}

void printJson(const Report& r, std::ostream& out) {
    out << "{\"requests\":" << r.requests << ",\"errors\":" << r.errors
        << ",\"error_rate\":" << errorRate(r.errors, r.requests);
    if (r.requests == 0) out << ",\"p50\":null,\"p95\":null";
    else out << ",\"p50\":" << r.p50 << ",\"p95\":" << r.p95;
    out << ",\"top_paths\":[";
    for (std::size_t i = 0; i < r.topPaths.size(); ++i)
        out << (i ? "," : "") << "{\"path\":" << jsonString(r.topPaths[i].first) << ",\"count\":" << r.topPaths[i].second
            << '}';
    out << "]}\n";
}

// One self-test case: "KIND ARGS = EXPECTED". Returns the actual result, or nullopt if the case is malformed.
std::optional<std::string> runCase(const std::string& line) {
    std::size_t eq = line.rfind(" = ");
    if (eq == std::string::npos) return std::nullopt;
    std::string left = line.substr(0, eq);
    std::istringstream in(left);
    std::string kind;
    in >> kind;
    if (kind == "parse") {
        std::string text = left.size() > 6 ? left.substr(6) : "";
        return parseLine(text) ? "valid" : "invalid";
    }
    std::vector<long long> numbers;
    for (long long x; in >> x;) numbers.push_back(x);
    if (kind == "percentile" && numbers.size() >= 2) {
        long long p = numbers.front();
        numbers.erase(numbers.begin());
        return std::to_string(percentile(numbers, p));
    }
    if (kind == "errors" && !numbers.empty()) {
        std::size_t errors = static_cast<std::size_t>(std::ranges::count_if(numbers, [](long long s) { return s >= 500; }));
        return errorRate(errors, numbers.size());
    }
    return std::nullopt;
}

void selfTest(std::istream& in, std::ostream& out) {
    int passed = 0, failed = 0;
    std::string line;
    while (std::getline(in, line)) {
        if (line.empty()) continue;
        auto got = runCase(line);
        if (!got) {
            out << "ERROR: " << line << '\n';
            ++failed;
            continue;
        }
        std::string expected = line.substr(line.rfind(" = ") + 3);
        if (*got == expected) {
            out << "PASS: " << line << '\n';
            ++passed;
        } else {
            out << "FAIL: " << line << " (got " << *got << ")\n";
            ++failed;
        }
    }
    out << passed << " passed, " << failed << " failed\n";
}

int main() {
    std::vector<Request> requests;
    Format format = Format::Text;
    std::string line;
    for (int lineNo = 1; std::getline(std::cin, line); ++lineNo) {
        if (lineNo == 1 && line == "selftest") {
            selfTest(std::cin, std::cout);
            return 0;
        }
        if (lineNo == 1 && (line == "format json" || line == "format text")) {
            format = (line == "format json") ? Format::Json : Format::Text;
            continue;
        }
        if (line.find_first_not_of(" \t\r") == std::string::npos) continue;
        if (auto r = parseLine(line)) requests.push_back(*r);
        else std::cout << "warning: line " << lineNo << ": malformed\n";
    }
    Report report = analyze(requests);
    if (format == Format::Json) printJson(report, std::cout);
    else printText(report, std::cout);
}
```

```hint
Thanks to part 3, this is a new **printer** for the same `Report`: write `printJson(const Report&,
std::ostream&)` next to the text printer, and pick one with an `enum class Format`.
```

```hint
Don't forget the edge cases: no requests at all (`null` percentiles), and paths that contain `"` or `\`.
```

```stdin
format json
GET /api/users 200 35
GET /api/"quoted" 500 41
BAD LINE
GET /back\slash 200 10
GET /api/users 200 12
```

```expected
warning: line 4: malformed
{"requests":4,"errors":1,"error_rate":25.0,"p50":12,"p95":41,"top_paths":[{"path":"/api/users","count":2},{"path":"/api/\"quoted\"","count":1},{"path":"/back\\slash","count":1}]}
```

```stdin
format json
GET /a 500 100
GET /b 503 300
GET /a 200 200
```

```expected
{"requests":3,"errors":2,"error_rate":66.7,"p50":200,"p95":300,"top_paths":[{"path":"/a","count":2},{"path":"/b","count":1}]}
```

```stdin
format json
```

```expected hidden
{"requests":0,"errors":0,"error_rate":0.0,"p50":null,"p95":null,"top_paths":[]}
```

```stdin
format text
GET /a 200 1
```

```expected hidden
requests: 1
errors: 0 (0.0%)
p50: 1 ms
p95: 1 ms
top paths:
  /a 1
```

```stdin
selftest
percentile 50 5 1 4 2 3 = 3
percentile 95 10 20 30 = 30
percentile 50 10 20 = 10
parse GET /a 200 5 = valid
parse FETCH /a 200 5 = invalid
parse GET /a 200 -5 = valid
errors 200 500 503 = 66.7
errors 200 = 0.0
```

```expected hidden
PASS: percentile 50 5 1 4 2 3 = 3
PASS: percentile 95 10 20 30 = 30
PASS: percentile 50 10 20 = 10
PASS: parse GET /a 200 5 = valid
PASS: parse FETCH /a 200 5 = invalid
FAIL: parse GET /a 200 -5 = valid (got invalid)
PASS: errors 200 500 503 = 66.7
PASS: errors 200 = 0.0
7 passed, 1 failed
```

```checks
must \bReport\s+analyze\s*\( :: Build the JSON from the same Report that analyze() computes.
must \bstruct\s+Report\b :: Keep the struct Report from part 3.
```
:::
