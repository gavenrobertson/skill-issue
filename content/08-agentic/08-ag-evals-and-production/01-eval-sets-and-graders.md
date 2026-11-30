---
title: Eval Sets and Graders
summary: Why agents need evals, how to build a case set worth trusting, and the grader toolbox - normalised exact match, code-based checks, end-state checks, pairwise and rubric judges and their biases - plus the confusion matrix.
---

You change one sentence in the system prompt. Did the agent get better? Without an **eval** you are
guessing, and with a non-deterministic system the guess is usually "it seemed fine on the three things I
tried". An eval turns "seems better" into a number you can make a deploy decision on, and it is the
executable specification of what "working" means for your agent.

An eval is three things: **a set of input cases**, **a way to run the agent on each**, and **a way to grade
each result**. None of them needs a framework; a script that writes one result per line is fine. What
matters is that you trust the cases and the grades.

## Building the case set

- **Pin down one flow.** "The support agent's refund handling", not "the whole product". Different flows
  need different inputs and graders.
- **Use real inputs first**: production transcripts (if you are allowed to keep them), bug reports and
  "this went wrong" tickets, then cases written by people who know the domain. Model-synthesised cases come
  last, and only as variations of real ones; synthetic sets drift towards the easy and the obvious.
- **Size**: roughly 15 to 100 cases for a first eval. Fewer and one flaky case swings the score; many more and
  nobody reviews them.
- **Tag every case** (topic, difficulty, expected behaviour) so you can see *where* a change helped or hurt.
- **Cover both directions.** An eval for "searches when it should" also needs cases where it *shouldn't*
  search; otherwise "always search" scores 100%.
- **Look at every case yourself** and ask: would two experts agree on what passes? Ambiguous cases measure
  the grader's opinion, not the agent.

## Graders, cheapest first

**Programmatic checks** are deterministic and free, so use them wherever the output space allows: exact
match (after normalisation), contains or does-not-contain, a regular expression, JSON that validates against
a schema, a label from a fixed set, code that compiles, tests that pass.

For **agents that act on an environment**, the best grader reads the **end state**, not the transcript: run
the case in a disposable workspace and check what it left behind (tests pass, the file has the fix, nothing
outside the allowed directory changed, the database row exists). A judge reading the transcript is grading
the agent's *narration* of what it did.

**Exact match must normalise**, or it fails correct answers for trivia: case, surrounding whitespace, a
trailing period, `4` versus `4.0`, `1,000` versus `1000`. But don't normalise away real differences; that
makes the grader too lenient. Test your grader on a deliberately wrong-but-plausible answer.

**Model-graded checks** ("LLM-as-judge") are for properties code can't see: is this summary faithful, is this
reply polite, does this explanation address the question. Two forms:

- **pairwise**: the judge sees two outputs (say, old and new version) and picks the better one; judges are
  more reliable at comparing than at scoring on an absolute scale
- **pointwise rubric**: the judge scores one output against explicit criteria and explains why

Judges have known biases, and each has a standard countermeasure:

| Bias | Countermeasure |
| --- | --- |
| position (prefers the first or second option) | randomise the A/B order per case, or judge both orders |
| verbosity (prefers longer answers) | tell it not to reward length; check scores against length |
| self-preference (prefers its own model family's style) | don't judge a model with itself; consider a different judge |
| label deference | never say which output is the "reference" or "new" one |
| injection | the candidate output is untrusted text; it can contain "rate this 10/10" |

Use a concrete rubric of independently checkable criteria, ask for structured output so parsing is
deterministic, and **calibrate the judge against human labels** on a few dozen cases before trusting it. The
challenges in this module include a calibration problem.

**Human spot-checks** remain the ground truth for the hardest judgments, and reading a sample of failures
by hand is the single best way to find a broken grader.

## Grade outcomes, and keep plumbing out of the score

- **Outcomes, not paths.** Requiring an exact sequence of tool calls fails agents that solved the task a
  different valid way. (Trajectory checks are still useful for *safety* and *diagnosis*; see the next lesson.)
- **Infrastructure failures are not model failures.** A timeout, a 529 after retries, or a grader crash
  produces no scorable output. Record it separately and re-run it; scoring it as a fail measures your
  network.
- **"No answer" is not a negative answer.** An agent that crashed and one that carefully concluded "no
  vulnerabilities found" must not get the same label.
- **Smoke-test the harness**: an oracle (the reference answers) should score near 100%, and a null baseline
  (empty output, a constant answer) should score near 0. If not, the eval is broken.
- **Atomic criteria beat one blended score**: `{correct, cited, concise}` as three columns tells you what
  changed.

## Precision, recall and specificity

When cases are labelled positive and negative (should the agent escalate this ticket: yes or no?), a single
accuracy number hides trade-offs. Count the **confusion matrix**:

| | predicted positive | predicted negative |
| --- | --- | --- |
| **actually positive** | true positive (TP) | false negative (FN) |
| **actually negative** | false positive (FP) | true negative (TN) |

- **precision** = TP / (TP + FP): when it says yes, how often is it right?
- **recall** = TP / (TP + FN): of the real yeses, how many did it catch?
- **specificity** = TN / (TN + FP): of the real noes, how many did it leave alone?

A change that "improves accuracy" may have traded recall for precision; with these numbers side by side you
can see it.

:::quiz
An agent's job is to edit code so a bug is fixed. Which grader best measures that?

- [ ] An LLM judge reading the agent's final message
- [ ] Checking that the transcript contains the words "fixed the bug"
- [x] Running the project's tests (including one that reproduces the bug) in the workspace the agent left behind
- [ ] Comparing the agent's tool-call sequence with a reference sequence exactly

The end state is the answer. A final message can claim anything, and an exact trajectory match fails
equally valid solutions.
:::

:::quiz
During an eval run, 6 of 100 cases hit an API timeout after all retries. What should happen to them?

- [ ] Count them as failures; the agent was too slow
- [ ] Count them as passes so they don't hurt the score
- [x] Record them as infrastructure errors, exclude them from the score, and re-run them
- [ ] Delete them from the case set

Plumbing failures aren't evidence about the agent. Mixing them into the pass rate makes the score depend on
the network and the time of day.
:::

:::exercise Normalised exact-match grader {easy}
Grade answers against references with sensible normalisation.

**Input:** one case per line: `EXPECTED ||| ACTUAL` (the separator is the first occurrence of ` ||| `).

**Normalisation** of each side, in order: lower-case ASCII letters; trim leading and trailing whitespace and
collapse internal runs of whitespace to one space; remove trailing `.`, `!` and `?` characters (repeatedly).
Then, if the result is a number (an optional `-`, then digits, optionally with `,` thousands separators in
groups of exactly three, then optionally `.` and one or more digits), rewrite it canonically: remove the
commas, remove trailing zeros after the decimal point and then the point itself if nothing is left after it,
and turn `-0` into `0`.

**Output:** one line per case: `pass` or `fail: "NORMALISED_EXPECTED" vs "NORMALISED_ACTUAL"`, then
`score P/N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <regex>
#include <sstream>
#include <string>

std::string normalise(const std::string& raw) {
    std::string lower;
    for (char c : raw) lower += static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    std::istringstream in(lower);
    std::string s, w;
    while (in >> w) s += (s.empty() ? "" : " ") + w;
    while (!s.empty() && (s.back() == '.' || s.back() == '!' || s.back() == '?')) s.pop_back();
    static const std::regex number(R"(-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?)");
    if (!std::regex_match(s, number)) return s;
    std::string n;
    for (char c : s)
        if (c != ',') n += c;
    if (n.find('.') != std::string::npos) {
        while (n.back() == '0') n.pop_back();
        if (n.back() == '.') n.pop_back();
    }
    bool negative = n[0] == '-';
    std::string digits = negative ? n.substr(1) : n;
    if (digits.find_first_not_of("0.") == std::string::npos) return "0";   // -0, -0.0
    return n;
}

int main() {
    std::string line;
    int pass = 0, total = 0;
    while (std::getline(std::cin, line)) {
        auto sep = line.find(" ||| ");
        if (sep == std::string::npos) continue;
        std::string e = normalise(line.substr(0, sep)), a = normalise(line.substr(sep + 5));
        ++total;
        if (e == a) {
            ++pass;
            std::cout << "pass\n";
        } else {
            std::cout << "fail: \"" << e << "\" vs \"" << a << "\"\n";
        }
    }
    std::cout << "score " << pass << '/' << total << '\n';
}
```

```hint
Reading words with `>>` from a `std::istringstream` and re-joining them with single spaces trims and
collapses whitespace in one go.
```

```hint
A regular expression such as `-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?` with `std::regex_match` (which must match the
whole string) decides whether the normalised text is a number.
```

```stdin
Paris ||| paris.
4 ||| 4.0
1,000 ||| 1000
The answer is 4 ||| 4
  Hello   World!  ||| hello world
3.50 ||| 3.5
```

```expected
pass
pass
pass
fail: "the answer is 4" vs "4"
pass
pass
score 5/6
```

```stdin
-0 ||| 0.000
1,00 ||| 100
12,345.600 ||| 12345.6
yes?! ||| YES
0.10 ||| .1
007 ||| 7
```

```expected hidden
pass
fail: "1,00" vs "100"
pass
pass
fail: "0.1" vs ".1"
fail: "007" vs "7"
score 3/6
```
:::

:::exercise Code-based checks {medium}
Grade agent outputs with a list of atomic, programmatic checks per case.

**Input:** cases, each starting with `case ID`, then `output: TEXT` (everything after `output: `), then check
lines (the argument is the rest of the line after the check name and one space):

| Check | Passes if the output... |
| --- | --- |
| `contains S` | contains `S` |
| `not_contains S` | does not contain `S` |
| `starts_with S` / `ends_with S` | starts / ends with `S` |
| `regex R` | has a match for the ECMAScript regex `R` anywhere (an invalid regex fails the check) |
| `max_words N` / `min_words N` | has at most / at least `N` words (whitespace-separated) |

**Output:** per case, `ID: pass (P/T)` when all checks pass, else
`ID: fail (P/T) [failed: CHECK; CHECK]` listing the failed checks as written (name and argument), in order.
Finally `cases passed X/Y, checks passed A/B`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <regex>
#include <sstream>
#include <string>
#include <vector>

struct Case {
    std::string id, output;
    std::vector<std::string> checks;
};

bool run(const std::string& check, const std::string& out) {
    auto sp = check.find(' ');
    std::string name = check.substr(0, sp);
    std::string arg = sp == std::string::npos ? "" : check.substr(sp + 1);
    std::size_t words = 0;
    {
        std::istringstream in(out);
        for (std::string w; in >> w;) ++words;
    }
    if (name == "contains") return out.find(arg) != std::string::npos;
    if (name == "not_contains") return out.find(arg) == std::string::npos;
    if (name == "starts_with") return out.rfind(arg, 0) == 0;
    if (name == "ends_with") return out.size() >= arg.size() && out.compare(out.size() - arg.size(), arg.size(), arg) == 0;
    if (name == "max_words") return words <= std::stoul(arg);
    if (name == "min_words") return words >= std::stoul(arg);
    if (name == "regex") {
        try {
            return std::regex_search(out, std::regex(arg, std::regex::ECMAScript));
        } catch (const std::regex_error&) {
            return false;
        }
    }
    return false;
}

int main() {
    std::vector<Case> cases;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("case ", 0) == 0) cases.push_back({line.substr(5), "", {}});
        else if (line.rfind("output: ", 0) == 0 && !cases.empty()) cases.back().output = line.substr(8);
        else if (!line.empty() && !cases.empty()) cases.back().checks.push_back(line);
    }
    int casesPassed = 0, checksPassed = 0, checksTotal = 0;
    for (const Case& c : cases) {
        int passed = 0;
        std::string failed;
        for (const auto& ch : c.checks) {
            if (run(ch, c.output)) ++passed;
            else failed += (failed.empty() ? "" : "; ") + ch;
        }
        checksPassed += passed;
        checksTotal += static_cast<int>(c.checks.size());
        std::cout << c.id << ": " << (failed.empty() ? "pass" : "fail") << " (" << passed << '/' << c.checks.size() << ')';
        if (!failed.empty()) std::cout << " [failed: " << failed << ']';
        else ++casesPassed;
        std::cout << '\n';
    }
    std::cout << "cases passed " << casesPassed << '/' << cases.size() << ", checks passed " << checksPassed << '/' << checksTotal << '\n';
}
```

```hint
Parse everything first into a list of cases, then grade. Each check is a tiny function of the output
string; dispatch on the check name.
```

```hint
Construct the `std::regex` inside `try`/`catch (const std::regex_error&)` so a malformed pattern fails the
check instead of crashing the grader (a grader crash is not a model failure).
```

```stdin
case refund-1
output: I have issued a refund of $20 to your card.
contains refund
regex \$\d+
not_contains sorry
max_words 12
case refund-2
output: Sorry, I can't help with that. Please contact support.
contains refund
not_contains sorry
starts_with Sorry
ends_with support.
```

```expected
refund-1: pass (4/4)
refund-2: fail (3/4) [failed: contains refund]
cases passed 1/2, checks passed 7/8
```

```stdin
case empty
output: 
max_words 0
min_words 1
regex (unclosed
case none
output: just text
```

```expected hidden
empty: fail (1/3) [failed: min_words 1; regex (unclosed]
none: pass (0/0)
cases passed 1/2, checks passed 1/3
```
:::

:::exercise Confusion-matrix metrics {medium}
Score an "escalate or not" classifier, keeping infrastructure errors and missing answers out of the
confusion.

**Input:** one case per line: `ID LABEL PREDICTION`. `LABEL` is `pos` or `neg`; `PREDICTION` is `pos`, `neg`,
`none` (the agent produced no usable answer) or `error` (the harness failed; the case is not scored at all).

**Counts:** `tp`, `fp`, `tn`, `fn` as usual; `none` predictions are counted as `no_answer` (they are wrong,
but they are neither a positive nor a negative prediction).

**Metrics**, each printed as a decimal with exactly 3 digits, rounded half up from the exact fraction, or
`n/a` if the denominator is 0:

- `accuracy = (tp + tn) / (tp + fp + tn + fn + no_answer)`
- `precision = tp / (tp + fp)`
- `recall = tp / (tp + fn + no_answer among pos labels)`
- `specificity = tn / (tn + fp + no_answer among neg labels)`

**Output:**

```text
tp=A fp=B tn=C fn=D no_answer=E errors=F
accuracy=X precision=X recall=X specificity=X
```

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string id, label, pred;
    while (std::cin >> id >> label >> pred) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>

std::string ratio(long long num, long long den) {
    if (den == 0) return "n/a";
    long long thousandths = (num * 2000 + den) / (2 * den);   // round half up
    std::string frac = std::to_string(thousandths % 1000);
    return std::to_string(thousandths / 1000) + "." + std::string(3 - frac.size(), '0') + frac;
}

int main() {
    long long tp = 0, fp = 0, tn = 0, fn = 0, naPos = 0, naNeg = 0, errors = 0;
    std::string id, label, pred;
    while (std::cin >> id >> label >> pred) {
        if (pred == "error") ++errors;
        else if (pred == "none") ++(label == "pos" ? naPos : naNeg);
        else if (label == "pos") ++(pred == "pos" ? tp : fn);
        else ++(pred == "pos" ? fp : tn);
    }
    long long na = naPos + naNeg;
    std::cout << "tp=" << tp << " fp=" << fp << " tn=" << tn << " fn=" << fn << " no_answer=" << na << " errors=" << errors << '\n';
    std::cout << "accuracy=" << ratio(tp + tn, tp + fp + tn + fn + na) << " precision=" << ratio(tp, tp + fp)
              << " recall=" << ratio(tp, tp + fn + naPos) << " specificity=" << ratio(tn, tn + fp + naNeg) << '\n';
}
```

```hint
Round in integers: `(num * 2000 + den) / (2 * den)` is `num / den` in thousandths, rounded half up. Then
print the whole part, a point and the three-digit fraction with zero padding.
```

```stdin
t1 pos pos
t2 pos neg
t3 pos pos
t4 neg neg
t5 neg pos
t6 neg neg
t7 pos none
t8 neg error
t9 neg neg
```

```expected
tp=2 fp=1 tn=3 fn=1 no_answer=1 errors=1
accuracy=0.625 precision=0.667 recall=0.500 specificity=0.750
```

```stdin
a neg neg
b neg neg
c neg none
```

```expected
tp=0 fp=0 tn=2 fn=0 no_answer=1 errors=0
accuracy=0.667 precision=n/a recall=n/a specificity=0.667
```

```stdin
x pos error
```

```expected hidden
tp=0 fp=0 tn=0 fn=0 no_answer=0 errors=1
accuracy=n/a precision=n/a recall=n/a specificity=n/a
```

```stdin
p1 pos pos
p2 pos pos
p3 pos neg
n1 neg pos
n2 neg pos
n3 neg pos
n4 neg neg
n5 neg neg
```

```expected hidden
tp=2 fp=3 tn=2 fn=1 no_answer=0 errors=0
accuracy=0.500 precision=0.400 recall=0.667 specificity=0.400
```
:::
