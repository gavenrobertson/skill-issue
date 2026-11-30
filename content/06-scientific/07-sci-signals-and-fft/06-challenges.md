---
title: "Signals & the FFT: Challenges"
summary: Hard problems built on fast transforms and careful signal handling, from big-integer multiplication and wildcard string matching via FFT to spectral analysis of arbitrary-length signals, delay estimation by cross-correlation and a heartbeat detector.
---

These problems combine the module's tools into complete programs. Several of them are only feasible with an
`O(N log N)` FFT: the constraints are chosen so that the `O(N^2)` approach is far too slow. When an answer is
an integer computed through floating point (convolutions of integers), round with `std::llround` and make sure
your FFT computes its roots of unity directly, not by repeated multiplication.

## Warm-up: predict the output

:::quiz
A circular convolution of length 4 is computed by multiplying the 4-point DFTs of `a = [1, 2, 3, 4]` and
`b = [1, 1, 0, 0]` **without** zero-padding. What comes out of the inverse DFT (rounded)?

- [ ] `1 3 5 7 4`
- [x] `5 3 5 7`
- [ ] `1 3 5 7`
- [ ] `3 5 7 4`

The linear convolution is `1 3 5 7 4`, five values, but a length-4 transform can only hold four: the last
term (`4`, at index 4) wraps around to index 0 and is added to the `1` there.
:::

:::quiz
An FFT-based integer multiplication produces a coefficient that is stored as `41.99999999998`. What does
each line print?

```cpp
double c = 41.99999999998;
std::cout << static_cast<long long>(c) << ' ' << std::llround(c) << '\n';
```

- [ ] `42 42`
- [x] `41 42`
- [ ] `41 41`
- [ ] `42 41`

A cast truncates toward zero, so it gives `41`; `std::llround` rounds to the nearest integer, `42`. Off-by-one
digits in an FFT multiplication are almost always this bug.
:::

## Problems

:::exercise Big-integer multiplication {hard}
Multiply two signed integers with up to `10^5` decimal digits each, in `O(n log n)` with an FFT.

Use one decimal digit per coefficient, least significant first, convolve the two digit sequences, then
propagate carries. Handle signs separately: the product of a negative and a positive number is negative, but
`0` is never printed as `-0`.

**Input:** two integers `a` and `b` on separate lines. Each is `0` or has no leading zeros, optionally
preceded by `-`.
**Output:** `a * b`, without leading zeros.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string a, b;
    std::cin >> a >> b;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <complex>
#include <cstddef>
#include <iostream>
#include <numbers>
#include <string>
#include <utility>
#include <vector>

using cd = std::complex<double>;

void fft(std::vector<cd>& a, bool inverse) {
    const std::size_t n = a.size();
    for (std::size_t i = 1, j = 0; i < n; ++i) {
        std::size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) std::swap(a[i], a[j]);
    }
    std::vector<cd> roots;
    for (std::size_t len = 2; len <= n; len <<= 1) {
        const double angle = (inverse ? 2 : -2) * std::numbers::pi / static_cast<double>(len);
        roots.resize(len / 2);
        for (std::size_t k = 0; k < len / 2; ++k) roots[k] = std::polar(1.0, angle * static_cast<double>(k));
        for (std::size_t start = 0; start < n; start += len)
            for (std::size_t k = 0; k < len / 2; ++k) {
                const cd u = a[start + k], t = roots[k] * a[start + k + len / 2];
                a[start + k] = u + t;
                a[start + k + len / 2] = u - t;
            }
    }
    if (inverse)
        for (cd& v : a) v /= static_cast<double>(n);
}

int main() {
    std::string a, b;
    std::cin >> a >> b;
    bool negative = false;
    if (a[0] == '-') { negative = !negative; a.erase(0, 1); }
    if (b[0] == '-') { negative = !negative; b.erase(0, 1); }
    if (a == "0" || b == "0") {
        std::cout << "0\n";
        return 0;
    }
    const std::size_t result_size = a.size() + b.size() - 1;
    std::size_t n = 1;
    while (n < result_size) n <<= 1;
    std::vector<cd> fa(n), fb(n);
    for (std::size_t i = 0; i < a.size(); ++i) fa[i] = a[a.size() - 1 - i] - '0';
    for (std::size_t i = 0; i < b.size(); ++i) fb[i] = b[b.size() - 1 - i] - '0';
    fft(fa, false);
    fft(fb, false);
    for (std::size_t i = 0; i < n; ++i) fa[i] *= fb[i];
    fft(fa, true);
    std::string digits;                 // least significant first
    long long carry = 0;
    for (std::size_t i = 0; i < result_size; ++i) {
        const long long v = std::llround(fa[i].real()) + carry;
        digits.push_back(static_cast<char>('0' + v % 10));
        carry = v / 10;
    }
    while (carry > 0) {
        digits.push_back(static_cast<char>('0' + carry % 10));
        carry /= 10;
    }
    while (digits.size() > 1 && digits.back() == '0') digits.pop_back();
    std::reverse(digits.begin(), digits.end());
    std::cout << (negative ? "-" : "") << digits << '\n';
}
```

```hint
Strip the signs first and remember whether exactly one was negative. If either number is `0`, print `0`
right away (that also avoids `-0`).
```

```hint
After the inverse FFT, coefficient `k` can be as large as `81 * min(n, m)`. Carry with integer arithmetic:
`v = round(c[k]) + carry; digit = v % 10; carry = v / 10`, and keep emitting the carry after the last coefficient.
```

```stdin
12345678901234567890
98765432109876543210
```

```expected
1219326311370217952237463801111263526900
```

```stdin
-999
999
```

```expected
-998001
```

```stdin
0
-123456789
```

```expected hidden
0
```

```stdin
-1
-1
```

```expected hidden
1
```

```stdin
99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999
99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999
```

```expected hidden
9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999800000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001
```

```stdin
-3664737828830059612330669705871502110728567220731339118786352864578657640127071898399589122555943121265208362905786332817670404406326152270428703525967974289420620495396462221612072114248567392226380980067169234950362448879189089584498831953515611178907788661300603496673665731072759379943776496802534621821849671263559341058428339462676679426941330550189069773082143750522968043668339970911632078989775242544011281354502097462013584633861533805982057727040398914637505294906228863388475136925859206903138858412369773342663774087305974232626009497373870052757569791415471395143224194383277305850324046019803977888560525677893730739915722045543072320922381281611338013399133698064556097069720147482455746401491752244614730568173853074956206832033250373586349257255241034586260944393103637832664286020127170151289474668145064754528553214205025380002598325929312464536640345346319772297067187281900482017196596774294341226584568158801337574838743955997863432882124769843841914913820888366649263046634674930545586804232153292598910079922664702229672665138211501658674160894258715176677490630943744986366535544701411775656384122813568886718219673633430230596939164194037665057400820789657194045420292904826983014618567741753853027692080741224029373357502254644565392580438489639552809090727678286632888057188654614043472155757265738293979162152794876513649938055485902064712103361962931709176902769320095234981426561948876406302477148568190437461502586024517612503222797814799220516145413539875274142626960484369687231775719491433113095071858898134970597260388737243232245296870813691715257389972150906082024445982384568050967519841550877463113002107794666622919389193753310163660358622817693082117711970704213921844873310964797783999554975987023958154264881186347759902126062175969627014841635513020037951144512728146250270702814107317236993586400180064782692072872587512979610134195208461122522519129509201599516784034903122563725367465296925915579697523893153177333719910372236635603815644993429711985278610893842779418536898039440770920179806256405882221787698501204353957452692418897822593491754054679642484712882342017493178384383118524662329173836962581518932740465005927963274535522716161638710499814155955001441174338808089933644037532454185542814660721547691669547865208193167013342156354904879297619182471063060789961241146179242170174340311079800964635519894692868760298821494377821892261870318834983997130568780862751898501736523143727151467633207343722643313679880503395107837526887017464045
668842704753147759551851227585747297023899365986984471801898153157898904972506015853188308570442238515413012339332219712732451456844805536081240706391976624217187151739806692278456059518859825341117256243672668460485920177882991653988998020037000599001877060218543331185278948605805697290298573435744203203726397017608030894617911969668677628897268067414474008959240978475303963921269037893312105662045341280060753177346108789326478795362574540812358435227865306696691995731500595566559109008930048558573365303064751295787908077274736323031637350378398170098645742297569666574413756942500045273664388755399197168488991662011337099621220591693721426480753418264743896095722173643320155949309767283831171275060243760204377567940105710808848652608020602718843984592134120289015453441019013569759775728477302723347089237036495955266983871952332013960488446694781533521754335999662622250466196619843745023817349405838087314908323006209792811033156124240171141285550625081854665847561395067386478622847138517087909213512418489081194368219538858853112556710327486845704358628404457776905954393378574851062165960168958770631184002910168507330821157941940080032246591056838613723737568939131841054322214418601019056260479133025391833159497654749995485456480943649513667706983650855174345719942234372039143910726166269838704345725015754369551943243376527647614624785064922373776205914646392981156090801132005053123761697982916277123256652544228518366820076825754778882739084381070766214655477189866766658098528958478871744480328848753340005018251079786153580848673588343403721830054033801590627530107933496711591886508525894004410547289876450755143787114447449405148845665660261401441408757278382496854662426643610094443204991306477163083535183204894537435522201391274700123265200160923064064439722464195436119
```

```expected hidden
-2451133161645875312720711926689027453313978674424735615804495530143963769694356195373277773248879795249507912855026880744486500761565642662301328028508555403737886255629548072934622137117849820814318027867372695689822858644105739095111593920736794086803060259165439295594000373566947623700536252348161840558568600746455637157804967195252887754870390170422737523023595822996941243950371938328882582280822319033647600469127888070990171702797405138872206161346928222185169573471552037866939287060534580100894437102394078752523520020583784905681186685361152364439471197490842194830528816918399590540568437840347204290613983842138909791570773562521469267859539368181406674976549240217435260581270425779212615266019015033892404562397914495169913638345549704839851982070258783406495028805383447091624999469414741966034425962662224192468295762784402512191088553136148594958168063794415983531603677634873156053332074363876575543285150869134571021756934157735746615080977239436359944744898476746326662695459420876571876958391389767758001299497218878770097582758798713459225862735214305674468654395166107634075344735220186606513158404091181337212526347448227460756796038225526782864059256026051930353422794117514102782695660722712691766799837291028943321868620564569378493672083704043347380564001155404738201466662291488622890754235517558292452975094728243780521814849129820222181908434542492705884176260295694766178376883638608952871123720505974807511907969123981274905075087438346545308804914320547672013187038416599971954315954886897694160432301153210637113971213445030263542945205771333649612901395167695836619724866783318586408487849024573001014279699353550367107243501515633221582378774257284875338469629130966096905052122027976684149281464544830448968192730554315386959360947179249026963533821433348575890701460125230261522672878432267736497328680702843640186749723450210490560220374891166649318771651506688788094826554717977496691397368626337383362939792943324958992354371064775578996955246090884005998519259411535581359787832601125237878457345049535554814751084853084800878819629621905883822332949899702425578191576273809240709637157848372493495910880367779203545797095011234705073667228359788466264005241221612086470093676034702736990866695875187377844567645271660960217500845063246738590535591767909189015668150817229493985226456654742019228062027835297252835083435973307871211971165084707329654606554855454735356331251767497696024850390382829884166379046584579379174363175916202652759526885607005660229404656092045776923238166601865145199520755135178891621462027592713577839086998890428089594758234381041050717239267641502507608605815638277161967545461602591723673568500727801690558142071276910132258094450604678036370808615801323801043728080445805934226113420171647540646867350183924053116154643624487005105268629749300040730838166323259107924436418452689350938848809037347645307266444861721826211839628331027834166370276291480135957626618459321149701319764140938581649664276626974051599375660800477643444310103166746050144130997910237935482347317551890406570137016131175158674392380109226046501835334043604047795990096770197146832509436338543361027706098560151772780329196594841152847906496631408831501369121865614904458796747684387303853685023507275542119324184526450564915254807995971566164924902488196624950624833635502526906038947051434839066000969730723875195866052553765718040658797107124852418284175376062312692399417038666005981021550651532692533364738073647548151963304759898522083609178136044740746567219998672865017171357357805181096516957027387297549538221258486832656623571357966820752652008359874050591060704192655213553332256447141740950415245307310276439196031259478870138748931626299591344127612995860258269046923876718620179924375900975065453241250662089179161750473108940301885143115590900025744769541539196129860338820179884991076143317202857137727686888101613896758797717237108069975564163993048617218361801270953993927519916568181543875070259281505937407805884901179446800500538512713580184686921638303709844876725446306589891501062798470844549208361499828722031847966375570324436894297579598429164221321215607127405008802069402467140853495765848243235357737976060245607658794267202585437149501152612063971571453843404084714482604172962095205686740976500518255651538176841355
```

```checks
must complex :: Use an FFT over std::complex<double>.
```
:::

:::exercise Wildcard pattern matching {hard}
Find every position where a pattern matches a text, when **both** may contain the wildcard `?`, which matches
any single character. Position `i` matches if for every `j`, `P[j]` and `T[i + j]` are equal or at least one
of them is `?`.

The FFT trick: map letters to `1 .. 26` and `?` to `0`. Then position `i` matches exactly when

```
S(i) = sum_j p_j * t_(i+j) * (p_j - t_(i+j))^2 = sum p^3 t  -  2 sum p^2 t^2  +  sum p t^3
```

is zero: each term is `>= 0` and vanishes only if one side is a wildcard or the letters are equal. Each of
the three sums is a **correlation**, i.e. a convolution with the reversed pattern, so `S` for all `i` takes
three FFT multiplications.

**Input:** the text `T` and the pattern `P` on two lines (lowercase letters and `?`; `1 <= |T|, |P| <= 2 * 10^5`).
**Output:** `matches K`, then the matching positions (0-based) in increasing order on one line separated by
spaces (an empty line if there are none).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string text, pattern;
    std::cin >> text >> pattern;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <complex>
#include <cstddef>
#include <iostream>
#include <numbers>
#include <string>
#include <utility>
#include <vector>

using cd = std::complex<double>;

void fft(std::vector<cd>& a, bool inverse) {
    const std::size_t n = a.size();
    for (std::size_t i = 1, j = 0; i < n; ++i) {
        std::size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) std::swap(a[i], a[j]);
    }
    std::vector<cd> roots;
    for (std::size_t len = 2; len <= n; len <<= 1) {
        const double angle = (inverse ? 2 : -2) * std::numbers::pi / static_cast<double>(len);
        roots.resize(len / 2);
        for (std::size_t k = 0; k < len / 2; ++k) roots[k] = std::polar(1.0, angle * static_cast<double>(k));
        for (std::size_t start = 0; start < n; start += len)
            for (std::size_t k = 0; k < len / 2; ++k) {
                const cd u = a[start + k], t = roots[k] * a[start + k + len / 2];
                a[start + k] = u + t;
                a[start + k + len / 2] = u - t;
            }
    }
    if (inverse)
        for (cd& v : a) v /= static_cast<double>(n);
}

int main() {
    std::string text, pattern;
    std::cin >> text >> pattern;
    const std::size_t n = text.size(), m = pattern.size();
    if (m > n) {
        std::cout << "matches 0\n\n";
        return 0;
    }
    auto code = [](char c) { return c == '?' ? 0.0 : static_cast<double>(c - 'a' + 1); };
    std::size_t size = 1;
    while (size < n + m - 1) size <<= 1;

    // correlation(p^a, t^b)[i] = sum_j p_j^a t_(i+j)^b, via convolution with the reversed pattern
    auto transform = [&](const std::string& s, int power, bool reversed) {
        std::vector<cd> f(size);
        for (std::size_t i = 0; i < s.size(); ++i) f[reversed ? s.size() - 1 - i : i] = std::pow(code(s[i]), power);
        fft(f, false);
        return f;
    };
    const auto p1 = transform(pattern, 1, true), p2 = transform(pattern, 2, true), p3 = transform(pattern, 3, true);
    const auto t1 = transform(text, 1, false), t2 = transform(text, 2, false), t3 = transform(text, 3, false);
    std::vector<cd> s(size);
    for (std::size_t i = 0; i < size; ++i) s[i] = p3[i] * t1[i] - 2.0 * p2[i] * t2[i] + p1[i] * t3[i];
    fft(s, true);
    std::vector<std::size_t> hits;
    for (std::size_t i = 0; i + m <= n; ++i)
        if (std::llround(s[i + m - 1].real()) == 0) hits.push_back(i);   // index m-1+i holds alignment i
    std::cout << "matches " << hits.size() << '\n';
    for (std::size_t k = 0; k < hits.size(); ++k) std::cout << (k ? " " : "") << hits[k];
    std::cout << '\n';
}
```

```hint
Reverse the pattern: with `q[k] = p[m-1-k]`, the convolution `(q * t)[m - 1 + i] = sum_j p_j t_(i+j)`. So the
value for alignment `i` sits at index `i + m - 1` of the convolution.
```

```hint
FFT is linear, so you can combine the three products in the frequency domain and do a single inverse
transform: `IFFT(P3·T1 - 2 P2·T2 + P1·T3)`.
```

```hint
The largest possible `S(i)` is about `26^4 * |P| ≈ 10^11`, well within what `double` FFTs round exactly. A
true match gives a value within `0.5` of `0`.
```

```stdin
abracadabra
a?r
```

```expected
matches 2
0 7
```

```stdin
he??o?world
hello
```

```expected
matches 1
0
```

```stdin
abc
abcd
```

```expected hidden
matches 0
```

```stdin
zzzz
???
```

```expected hidden
matches 2
0 1
```

```stdin
mississippi
?ss?
```

```expected hidden
matches 2
1 4
```

```stdin
abaaaabbbbbbabbbabbaaabbaabbbabbbabbabbbbaabbbabaabbbaabbbbaaababbaaab?bb?bbabbbababbabbbaaaabbbabaaaaabaabb?babaaabaa?babbbabaababaaabaaabaabaabaababbbbabbabaababbbbbabaaababaabbbbaabbababbabbbaaaab?abbababbbbaaabbbbabbbbaaababbabbbaabbaaabbbbaaab?babbabbbbababbbabaaababaabab?bbaababaabbbabaabaaaababababbbaababbabbaaaaabbbbabbaaaa?aabbbbbaabaabbbaaabaaaaabaaaaabbbaabaaabbbbbaaabbbbbbbaabbabaaaaababbabaaaabababbaaaaabaababbaa?aabbabaaabbaaabbbbaaaabaabaabbabbbabaabbbaaabbaabaabaaaabbbbbbaaabbbbabbbabbbbaa?bbbaaaabbbabbabaabaab?abaaabababbaabbbbabbaaabaabbabaabbabaabaa?aabaaaaaa?aba?ab?bb?ab?baabaabbaaabbaabbbabab?baaaabababbbbbaaaaaaabbbbbbbab?bbababbbaaababaaaabbbbbbaaaabaaaaaabbba?bababaaaabbbababaaababaaabbbababaaabbbababaaabaaaabbaabbbabbababaabaaabbaababbababaaaabaaabaabbbaa?aa?abababbbbabbaabaaababbbbaabbbababbbb?bbbab?babbbaab?aabbabbabaaaabbaababbbabaaaba?bababababbaabbbbaabbbbaabababbbab?bbbabaabaaab?bbaabbbbbbbbabbbaabbbbbbabbbaabbbaabbb?aabbaabaaabaabbaba?babaaabbbabbabbbbaaabbaabbbaaaabbaba?abaaabbabaabbabb?aabaaabbbbbabaaaaa?abbbabaaababbababa?bbaa?abbbbaabbbabbbababaaaaabaabb??bbbbb?bbaaabababbaabaabbaaabbbabbaaab?aabbbbbbbbbabbababb?aaaaabbaababbabbaaaab?babbabbbbaaaaababaaababbaabaaaaaabbaababbbbababbababbbbabaaabbaaba?bbbabbabbbbabab?baa?baabaabbabbbaababaabaabaabbbbbababbbbaabaaaababaaabaabbbabaabbaaabbaaaaaaa?ababbaaababbaabaaaabbaaabaabbaaaabaabbaabbbabbabaaaabaaabaaaaaaaaa?ababaabbaaaabaaababaabbbbabbabbb?babbaaaaabaaabababbbab?bbbbba?aabababbabbbbbaaaaabbabbbbbbabaabaaabbaaabbaabbbbbabbbbaababbbaaaabbbabbbaaabaababbaa?baabaaaaaaab?baabbb?aabaabbabababa?aaabaababbbbbaaabaabbababaaaabbaabaaaba?abbabaabbabaabab?bbbbabaaabaaaaaa?bababbbabbabbaababbaabbbaaabbabbbabbabbabaabaab?bababbbaab?aaababbaaabbbbba?bbabbbababaabbbaabbbaaaabaaaba?ababbbabbbaba?babab?bb?abaaabbabbaabbbaaabababaabaabbbbbaabbbbaabbaaabbababababbbaababbaaaabbbababaaabaaababbabaaaababbaaaababaaaababbbbaaaababaaabbabaaababbbbbbbbbabbabbaaabbaaabbbaab?bbaabbbaabbb?babaaaaababa?bb?baabbbabaabaaabaabbaaabbaabbaaaabbbbabbaabbabbabbabaaabbaabbabbbbbbaaabababaaabaaabaababbbbabaaaabbbbabbabbbbbaaaabbabababbbaaaabbabaabaaabbbb?bbaabbabbbaabbb?baaaabbbbbbbbbaabbaababaaaa?aba?ab?bbaaababa?abbabababa?abaaabababa?abb?bbabbaaabbbbaabab?ba?aabaaaaabbbbaabaababbaaaabbbbabbabaaaaabababaaab?bbbbbabbabaaabaaababbaaaaaaaaa??aabbbaaaaba??baaabbbbbbbbbbaaaaaaabbbbbaab?aabbaaaa?bbba?babaabbbbbaabaaaababbaaaabbaaaabaaaaabaaabaaabaabababbbbbaababbbabaaabaaab?abbbbaabaaa?aabbabaaaaaaaaabaaaaaabaababbabaaaaabb?abaabbabbabbaaabaaaaaabbabbaabbabbabaababbbabbaabbabbabaaabbb?bab?aaaaaaaabaabbbbab?aaabaaabbbababaaa?baaaaaaaabbbaaabbabbabbbaabaaaabababbbbabbaabbbbbbabbaaabaababbabbaabbbaaababaaaababaaabaaabbbaabbabbbabbbababbbbbbbaaabaabbbbababbbbaaaabaaaaabbabbaabbabaaabbbbbbabbabbaaabaabbabb?bababaabbbbababaaabab?bababa?bbabab?abbaaaaaabbaaabbabbabaabbbbbbabbabbabaabbaabbaababbababbaa?aa?aabbaababbabbabbbaa?bbbbaaabbbaabbbbabbaabbaaaaabaaaabbbbbabaaa?ababbabaaababbaab?baaaabaaaabbababa?abbbbbb
babbb?b????a
```

```expected hidden
matches 30
69 160 259 498 588 628 863 902 908 1053 1087 1105 1106 1444 1469 1487 1500 1607 1654 1677 1703 1748 1783 1798 1935 2222 2241 2445 2711 2721
```
:::

:::exercise Strongest frequencies {hard}
Find the `K` strongest frequencies in a real signal of **any** length `N` (not necessarily a power of two):
compute the exact DFT bins `X[k]` for `k = 1 .. floor(N/2)` (DC excluded), sort them by decreasing magnitude
(equal magnitudes: smaller `k` first; the tests have clear gaps) and print the top `K`.

For each bin print its frequency `k * fs / N` and its amplitude `2|X[k]| / N` (or `|X[k]| / N` if `2k = N`).
With `N` up to 4096, an `O(N^2)` DFT with a precomputed table of the `N` roots of unity is fast enough.

**Input:** `fs N K` (`2 <= N <= 4096`, `1 <= K <= floor(N/2)`), then `N` samples.
**Output:** `K` lines `frequency amplitude`, both with 3 digits after the decimal point.

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <complex>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

int main() {
    double fs;
    std::size_t n, k_top;
    std::cin >> fs >> n >> k_top;
    std::vector<double> x(n);
    for (auto& v : x) std::cin >> v;
    std::vector<std::complex<double>> roots(n);
    for (std::size_t m = 0; m < n; ++m)
        roots[m] = std::polar(1.0, -2 * std::numbers::pi * static_cast<double>(m) / static_cast<double>(n));
    struct Bin { std::size_t k; double mag; };
    std::vector<Bin> bins;
    for (std::size_t k = 1; 2 * k <= n; ++k) {
        std::complex<double> sum = 0;
        std::size_t idx = 0;                         // (k * j) % n, updated incrementally
        for (std::size_t j = 0; j < n; ++j) {
            sum += x[j] * roots[idx];
            idx += k;
            if (idx >= n) idx -= n;
        }
        bins.push_back({k, std::abs(sum)});
    }
    std::stable_sort(bins.begin(), bins.end(), [](const Bin& a, const Bin& b) { return a.mag > b.mag; });
    std::cout << std::fixed << std::setprecision(3);
    for (std::size_t i = 0; i < k_top; ++i) {
        const Bin& b = bins[i];
        const double scale = 2 * b.k == n ? 1.0 : 2.0;
        std::cout << static_cast<double>(b.k) * fs / static_cast<double>(n) << ' ' << scale * b.mag / static_cast<double>(n) << '\n';
    }
}
```

```hint
Precompute `roots[m] = e^(-2 pi i m / N)` once; bin `k` then needs `roots[(k * j) % N]`, and the index can be
advanced by `k` modulo `N` without any multiplication.
```

```hint
`std::stable_sort` with "greater magnitude first" keeps bins with equal magnitudes in increasing `k`.
```

```stdin
8 8 1
0 1 0 -1 0 1 0 -1
```

```expected
2.000 1.000
```

```stdin
500 1000 3
2.1069 2.0107 2.0624 3.0161 3.1626 0.5665 -2.3000 -1.9965 -0.8174 -1.0360 -1.6898 0.4895 2.7714 2.8417 0.7526 -0.1283 1.0702 0.1951 -1.6223 -0.9478 1.4179 2.3843 1.5139 0.6708 1.4204 0.6449 -2.2192 -3.2601 -1.6261 0.4119 0.2874 0.8097 2.9235 4.2720 2.3081 -0.3109 -0.2318 0.1691 -1.0352 -2.1105 -0.7053 1.8278 2.0577 0.4047 0.5849 1.0581 0.2820 -2.1068 -1.5982 0.8404 1.7799 1.3976 1.9648 3.0366 2.9431 -0.3467 -2.7004 -1.8204 -0.8503 -1.6783 -1.5282 1.2127 3.7919 2.8804 0.6669 0.6190 0.8347 -0.7123 -1.9329 -1.2327 1.4826 1.9326 0.6576 1.0380 1.5380 0.6945 -2.2989 -2.7844 -1.0166 0.3584 0.5959 1.3034 3.3239 4.3309 1.6096 -0.5367 -0.3457 -0.4516 -2.2487 -2.3097 -0.5627 1.9557 2.1621 0.7186 1.0387 1.4800 -0.0862 -1.9008 -1.5653 0.9545 1.5838 0.9617 1.8287 2.9220 2.1000 -0.7137 -2.6588 -1.7749 -0.7431 -1.4217 -0.9636 1.9303 4.0311 2.9388 0.8975 1.4450 1.2167 -1.0371 -2.6356 -1.3499 0.8902 1.5670 0.3144 1.3054 1.9475 0.7759 -1.8719 -2.1574 -0.3512 0.7245 -0.0349 1.2180 3.6846 3.8739 1.1335 -0.9008 -0.3682 -1.1520 -2.8872 -2.7525 0.0564 2.0850 1.7988 1.1363 1.9965 1.9418 -0.0567 -1.7599 -0.8679 0.8961 1.0794 0.4212 1.2243 2.5239 1.2434 -1.0317 -2.0089 -0.7610 -1.1395 -1.4220 -0.2120 2.9541 3.8776 2.7155 0.8600 1.3376 0.7103 -1.6527 -2.8481 -0.9839 1.1039 1.0604 0.3859 1.8811 2.7800 0.8674 -1.6916 -1.1447 0.5058 0.4319 0.0315 1.3941 3.6086 3.0455 0.1041 -0.8303 -0.2905 -1.0727 -2.7473 -2.3158 0.9085 2.6853 2.0278 1.8869 2.3553 2.4071 -0.6613 -2.1262 -1.1176 0.2740 0.2818 -0.1060 1.5794 3.0345 1.0594 -1.5535 -1.6038 -0.3248 -0.9030 -1.5434 0.6179 3.3357 3.6950 2.1832 0.9154 1.3280 -0.2237 -2.6733 -2.9725 -0.6683 1.0542 0.5372 0.8851 2.4307 2.7379 0.6703 -1.1530 -0.5610 0.4962 0.1415 -0.5817 1.2256 3.2468 2.1031 -0.3238 -0.8377 -0.3120 -1.4513 -2.9643 -1.3973 1.7734 2.7909 1.8252 1.7915 3.1962 1.6953 -0.8823 -2.4123 -1.2883 0.1226 -0.8322 -0.4960 1.8131 2.6282 1.2993 -1.0922 -0.9020 -0.1927 -0.6631 -1.2964 0.8514 3.3952 3.3302 1.6410 1.0009 0.8718 -0.6775 -3.3232 -3.2763 -0.5321 1.0004 0.4563 1.2951 3.2142 3.2980 0.5597 -1.1181 -0.3371 0.0133 -0.6888 -0.6221 1.1272 3.2113 1.7575 -0.5408 -0.3729 0.0412 -1.1956 -2.6634 -0.8021 2.2739 2.9404 2.2156 2.2655 3.1006 1.1916 -1.5853 -2.4715 -1.1449 -0.3667 -1.1624 0.1661 2.6979 3.4354 1.1752 -0.2655 -0.0439 0.5712 -0.7823 -1.4212 0.6899 2.9930 2.3957 0.9932 0.8545 0.6349 -0.9462 -3.5377 -2.2881 -0.1660 0.8902 1.0026 1.8687 3.6622 3.0972 0.3499 -0.9712 -0.3691 -0.2240 -1.6482 -0.8666 1.1940 2.5520 1.2836 -0.2280 0.4811 0.4555 -1.3700 -2.0317 -0.1362 2.1818 2.3282 1.8613 2.5666 2.6022 0.8201 -2.0421 -2.6540 -1.1195 -0.9609 -1.0809 0.4725 3.1648 3.0856 1.5187 0.0627 0.5265 0.3868 -1.4615 -1.5288 1.0319 2.2803 1.6062 0.4698 1.3203 1.1713 -1.5056 -3.0809 -1.9421 0.5338 1.2394 1.2497 2.6055 3.9932 2.4630 -0.2124 -1.0132 -0.8778 -0.9975 -2.5549 -1.3042 1.5398 2.7567 1.0926 0.3393 1.1955 0.4402 -1.2640 -2.1723 0.2680 2.0098 1.5860 1.2902 2.2350 2.3365 -0.1614 -2.6310 -2.5885 -1.1094 -0.7962 -0.8305 1.2356 3.9472 3.4958 1.4442 0.2460 0.9222 -0.0854 -1.9184 -1.8527 0.7068 2.2630 0.8217 0.8555 1.7116 0.8392 -1.5410 -2.4613 -1.0608 0.6970 1.1304 1.0286 3.1015 3.7381 1.8827 -0.7116 -1.6385 -1.0494 -1.6503 -2.3345 -0.4802 1.9163 2.7054 1.5056 1.1092 1.9079 0.5457 -1.8521 -2.0410 0.1205 1.7143 1.0096 0.9862 2.0416 1.8773 -0.7961 -2.3935 -1.5228 -0.3292 -1.0818 -0.8085 2.2446 4.1088 3.3799 0.9615 0.5419 0.6529 -1.0356 -2.7511 -2.1371 0.8928 1.7962 0.5262 0.9325 2.2409 1.2068 -1.4654 -2.2398 -0.2549 0.6946 0.8073 1.1735 3.1189 3.7446 1.2110 -1.2884 -1.2281 -0.9962 -1.8525 -2.3358 -0.2528 2.9166 2.9365 1.7555 1.9422 2.1318 0.6923 -1.7481 -1.6993 0.4411 1.1666 0.2352 0.9613 2.1222 1.7626 -0.8476 -2.4777 -1.1632 -0.1665 -0.7187 -0.3181 2.8202 4.2657 2.6274 0.8603 0.5973 0.3072 -1.8402 -2.9676 -1.6243 0.9904 1.5241 1.0750 1.3579 2.8215 1.5406 -1.3395 -1.6169 -0.1767 0.4785 -0.0691 0.5732 2.7550 3.1988 0.4571 -1.3492 -0.7212 -0.9382 -1.9737 -2.0471 0.8779 2.8546 2.8353 1.9301 1.9364 2.4662 -0.3403 -2.4867 -2.0966 0.0290 0.3872 -0.4383 1.2919 2.6473 1.8305 -0.6988 -1.6078 -0.4729 0.0129 -0.8233 -0.0118 2.9717 3.7012 1.7310 0.2803 0.2214 -0.3404 -2.2651 -3.4521 -1.0496 1.2657 1.0622 1.4117 2.7026 3.0024 1.5711 -1.2676 -1.2782 0.3798 -0.1270 -0.6255 0.9246 2.9162 2.4010 0.2793 -0.9226 -0.4337 -1.0691 -2.1280 -1.5823 1.2618 3.0321 2.5784 1.5956 2.3712 1.9768 -0.9417 -3.0692 -1.8729 -0.2521 -0.0393 -0.2594 1.8435 3.4202 2.0180 -0.6674 -1.0424 0.4218 -0.0286 -1.0309 0.1382 2.6898 3.3099 1.3195 0.2779 0.5902 -0.3209 -2.9719 -3.2721 -0.3472 1.6799 1.6200 1.2856 2.8718 3.3198 0.9380 -1.3379 -1.4169 -0.1731 -1.0193 -1.4320 0.7800 2.7831 2.1343 -0.1654 -0.5510 -0.0473 -0.7750 -1.9128 -0.7719 1.6945 2.9153 2.3077 1.8017 2.5343 1.1418 -1.7367 -3.3237 -1.5877 -0.3954 -0.3828 0.2813 2.1852 3.6387 2.0745 0.0179 -0.2621 0.2970 -0.8855 -1.2849 -0.0622 2.3448 2.5040 0.6852 0.3801 0.5672 -0.4783 -3.0908 -2.7133 0.2004 1.4183 1.3028 2.0928 3.6984 3.1448 0.1739 -1.7816 -1.0914 -0.7308 -1.7372 -1.3316 0.9848 3.1259 2.1734 0.4033 0.1986 0.8779 -0.7630 -2.0836 -0.6010 2.3742 2.8742 1.3837 1.4957 2.1412 0.6165 -2.3327 -3.1708 -1.5874 -0.2405 -0.3115 0.5489 3.2837 3.9489 1.6443 0.0984 0.3545 0.0530 -1.6299 -1.9526 0.1553 2.3302 2.0951 0.5134 0.8172 0.7731 -0.6256 -2.4599 -2.0537 0.4829 1.8313 1.5487 1.9479 3.7858 2.5369 -0.1856 -1.8613 -1.4387 -1.2638 -1.8706 -1.3469 1.6312 3.0556 1.8357 0.8847 1.1177 1.0320 -0.8194 -1.8971 -0.2033 2.1778 1.8388 1.1485 1.6071 2.3009 0.3817 -2.3169 -2.4395 -0.5875 -0.0665 -0.3289 1.2889 3.9019 3.8676 1.4929 -0.2457 0.3426 -0.0199 -2.2119 -2.5008 -0.0118 2.0066 1.2695 0.8156 1.0140 1.3501 -0.8234 -2.2211 -0.9394 0.8911 1.1405 1.0008 2.3092 3.7879 1.7451 -1.2309 -2.2164 -1.4060 -1.5628 -2.1007 -0.8439 1.9984 3.1865 1.8799 0.8928 1.7612 0.9103 -1.2712 -2.0341 -0.3271 1.3540 1.3253 0.8048 1.5406 2.1064 0.1888 -2.4120 -2.1362 -0.5518 0.2132 0.0085 1.6544 4.0669 3.5732 0.9176 0.1652 0.1638 -1.1202 -3.1189 -2.3938 0.3156 2.1407 1.3847 1.0459 1.8554 1.6235 -0.6944 -2.1622 -0.3877 1.0661 0.9057 0.9244 2.0709 3.2355 1.0762 -1.2545 -2.1186 -0.8265 -1.3175 -1.9267 -0.4472 2.7080 3.6281 1.7749 1.4517 1.8698 0.9109 -1.8987 -2.2557 -0.5173 1.1568 0.3879 0.7364 1.7745 2.4116 -0.3215 -1.9751 -1.1462 -0.0449 0.0761 -0.2112 1.9664 3.7565 2.7957 0.4671 -0.1061 -0.2123 -1.4633 -3.4714 -2.1721 0.7961 2.2951 1.5526 1.7195 2.4945 1.8964 -0.6211 -2.0191 -0.3612 0.6434 -0.2282 0.5474 2.3558 2.7010 0.7890 -1.6008 -1.3850 -0.6422 -1.6247 -1.8984 0.5022 3.4292 3.2187 1.6873 1.7890 1.7372 0.2366 -2.6006 -2.4929 -0.5520 0.7430 -0.1702 0.5773 2.3757 2.5448 0.0563 -1.6618 -0.5116 0.5105 -0.3775 -0.4193 2.0344 3.4477 1.8854 -0.0447 -0.4752 -0.0087 -2.0489 -3.2697 -1.4309 1.5183 2.3115 1.4980 2.1813 3.2178 1.4927 -1.1666 -1.7418 -0.1658 0.2143 -0.5896 0.1218 1.9847 2.5527 0.3387 -1.0666 -0.8257 -0.3649 -1.4454 -1.2542 1.3932 3.5389 2.7264 1.7265 1.9082 1.5712 -0.8957 -3.1734 -2.7771 -0.2403 0.5834 0.0627 1.5420 3.5002 2.4353 0.2859 -0.9018 -0.1914 -0.1653 -1.1259 -0.3152 2.2586 3.0157 1.6171 -0.2910 -0.0037 -0.4770 -1.9045 -3.1923 -0.4948 1.8802 2.1797 1.7872 2.6411 3.6420 1.5592 -1.4174 -1.8894 -0.8945 -0.4513 -1.3626 0.4019 2.4087 2.6390 0.6337 -0.7476 0.2023 -0.3060 -1.7746 -1.3330 1.8546 3.4945 2.3531 1.0910 1.7117 1.2870 -1.5659 -3.3425 -2.0239 -0.4172 0.0465 0.2968 1.9751 3.8065 2.6540 -0.1962 -0.6402 -0.0540 -0.4357 -1.7324 -0.4634 1.7510 2.6824 0.6282 0.2071 0.5519 -0.1267 -2.2159 -2.3735 0.1581
```

```expected
50.000 2.002
120.500 1.198
31.000 0.701
```

```stdin
90 45 2
3.103 3.898 0.620 -2.794 -2.893 -1.200 -1.225 -0.961 1.911 4.589 2.822 -0.860 -2.137 -1.309 -2.187 -2.977 -0.184 3.702 3.974 1.155 -0.342 -0.463 -1.740 -4.033 -2.765 1.464 3.481 2.077 0.875 1.394 -0.190 -3.628 -4.245 -0.932 1.806 1.612 1.738 2.898 2.043 -1.665 -4.328 -2.488 -0.120 0.515 0.826
```

```expected hidden
10.000 3.031
22.000 1.537
```

```stdin
10 10 1
1 -1 1 -1 1 -1 1 -1 1 -1
```

```expected hidden
5.000 1.000
```

```stdin
7 7 2
3 1 4 1 5 9 2
```

```expected hidden
1.000 2.328
2.000 2.030
```
:::

:::exercise Find the delay {hard}
A sensor records a signal `a`, and a second sensor records `b`, a delayed and noisy copy. Estimate the
delay by maximizing the **cross-correlation**

```
c[L] = sum over j with 0 <= j < m and 0 <= j + L < n of a[j + L] * b[j],      L = -(m-1) .. n-1
```

With `n, m` up to `2 * 10^5` that's `O(nm)` directly, so compute all `c[L]` with one FFT convolution of `a`
and the reversed `b`.

The data is generated with the course PRNG (seed `S`), all from one generator in this order:
`a[i] = bounded(201) - 100` for `i = 0 .. n-1`; then for `j = 0 .. m-1`: if `0 <= j + d < n`,
`b[j] = a[j + d] + bounded(2E + 1) - E` (noise), otherwise `b[j] = bounded(201) - 100`. (Compute these as
signed integers.)

**Input:** `S n m d E` (`1 <= n, m <= 2 * 10^5`, `|d| < n`, `0 <= E <= 1000`).
**Output:** two lines: `best L c` with the lag of the largest correlation and its value, and `second L c`
with the largest correlation among all **other** lags (omit this line when `n = m = 1`, which has only one
lag). Ties go to the smaller lag.

```cpp starter
#include <bit>
#include <cstdint>
#include <iostream>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
}
```

```cpp solution
#include <bit>
#include <cmath>
#include <complex>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <numbers>
#include <utility>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

using cd = std::complex<double>;

void fft(std::vector<cd>& a, bool inverse) {
    const std::size_t n = a.size();
    for (std::size_t i = 1, j = 0; i < n; ++i) {
        std::size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) std::swap(a[i], a[j]);
    }
    std::vector<cd> roots;
    for (std::size_t len = 2; len <= n; len <<= 1) {
        const double angle = (inverse ? 2 : -2) * std::numbers::pi / static_cast<double>(len);
        roots.resize(len / 2);
        for (std::size_t k = 0; k < len / 2; ++k) roots[k] = std::polar(1.0, angle * static_cast<double>(k));
        for (std::size_t start = 0; start < n; start += len)
            for (std::size_t k = 0; k < len / 2; ++k) {
                const cd u = a[start + k], t = roots[k] * a[start + k + len / 2];
                a[start + k] = u + t;
                a[start + k + len / 2] = u - t;
            }
    }
    if (inverse)
        for (cd& v : a) v /= static_cast<double>(n);
}

int main() {
    std::uint64_t seed;
    long long n, m, d, e;
    std::cin >> seed >> n >> m >> d >> e;
    Rng rng(seed);
    std::vector<long long> a(static_cast<std::size_t>(n)), b(static_cast<std::size_t>(m));
    for (auto& v : a) v = static_cast<long long>(rng.bounded(201)) - 100;
    for (long long j = 0; j < m; ++j) {
        if (j + d >= 0 && j + d < n)
            b[static_cast<std::size_t>(j)] = a[static_cast<std::size_t>(j + d)] + static_cast<long long>(rng.bounded(static_cast<std::uint64_t>(2 * e + 1))) - e;
        else
            b[static_cast<std::size_t>(j)] = static_cast<long long>(rng.bounded(201)) - 100;
    }
    // conv(a, reversed b)[t] = sum_j a[t - (m-1) + j] * b[j]  =>  lag L = t - (m - 1)
    const std::size_t total = static_cast<std::size_t>(n + m - 1);
    std::size_t size = 1;
    while (size < total) size <<= 1;
    std::vector<cd> fa(size), fb(size);
    for (std::size_t i = 0; i < a.size(); ++i) fa[i] = static_cast<double>(a[i]);
    for (std::size_t j = 0; j < b.size(); ++j) fb[b.size() - 1 - j] = static_cast<double>(b[j]);
    fft(fa, false);
    fft(fb, false);
    for (std::size_t i = 0; i < size; ++i) fa[i] *= fb[i];
    fft(fa, true);
    long long best_lag = 0, best = 0, second_lag = 0, second = 0;
    bool have_best = false, have_second = false;
    for (std::size_t t = 0; t < total; ++t) {
        const long long lag = static_cast<long long>(t) - (m - 1);
        const long long c = std::llround(fa[t].real());
        if (!have_best || c > best) {
            if (have_best) {
                second = best;
                second_lag = best_lag;
                have_second = true;
            }
            best = c;
            best_lag = lag;
            have_best = true;
        } else if (!have_second || c > second) {
            second = c;
            second_lag = lag;
            have_second = true;
        }
    }
    std::cout << "best " << best_lag << ' ' << best << '\n';
    if (have_second) std::cout << "second " << second_lag << ' ' << second << '\n';
}
```

```hint
Reverse `b` and convolve: entry `t` of the result is `c[t - (m - 1)]`. So index `0` is lag `-(m-1)` and
index `n + m - 2` is lag `n - 1`.
```

```hint
Scan lags in increasing order and replace the best (or second best) only on a **strictly** larger value:
that implements "ties go to the smaller lag". When a new best appears, the old best becomes the second.
```

```hint
Correlations reach about `m * 100 * (100 + E)`, around `4 * 10^9`: exact after rounding, but use `long long`.
```

```stdin
1 10 6 3 0
```

```expected
best 3 20716
second -1 3550
```

```stdin
2024 200000 150000 1234 30
```

```expected
best 1234 505171701
second 4371 5893811
```

```stdin
7 1 1 0 0
```

```expected hidden
best 0 1600
```

```stdin
99 5000 8000 -2500 200
```

```expected hidden
best -2500 16902284
second -1474 2075582
```

```stdin
5 100000 100000 -99999 1000
```

```expected hidden
best -2340 4133646
second 10690 4065425
```
:::

:::exercise Heartbeat detector {hard}
Count heartbeats in an ECG-like integer signal and estimate the heart rate. The pipeline uses only integer
arithmetic until the final rate:

1. **Smooth** with a moving sum of width `L`: `s[i] = x[i] + ... + x[i+L-1]` for `i = 0 .. N-L`.
2. **Peaks** of `s` with the plateau rule (a maximal run of equal values `s[l..r]` with both neighbors
   existing and lower; position `(l + r) / 2`), keeping only peaks with `s >= H`.
3. **Refractory period:** by decreasing `s` (equal values: smaller position first), keep a peak only if every
   kept peak is at least `D` positions away.
4. Each kept peak at position `p` of `s` is a beat at sample `p + (L - 1) / 2` (integer division).

**Input:** `fs N L H D` (`1 <= L <= N <= 10^6`), then `N` integers.
**Output:** `beats B`, then the beat sample indices in increasing order on one line (an empty line if `B = 0`),
then, if `B >= 2`, `mean RR R ms` and `rate F bpm`, where `R = 1000 * (last - first) / ((B - 1) * fs)` (3 digits
after the decimal point) and `F = 60000 / R` (1 digit after the decimal point); if `B < 2`, print `rate unknown`.

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <set>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    double fs;
    std::size_t n, len;
    long long h, d;
    std::cin >> fs >> n >> len >> h >> d;
    std::vector<long long> x(n);
    for (auto& v : x) std::cin >> v;

    std::vector<long long> s(n - len + 1);
    long long run = 0;
    for (std::size_t i = 0; i < n; ++i) {
        run += x[i];
        if (i >= len) run -= x[i - len];
        if (i + 1 >= len) s[i + 1 - len] = run;
    }
    struct Peak { long long pos, value; };
    std::vector<Peak> candidates;
    for (std::size_t l = 1; l + 1 < s.size();) {
        std::size_t r = l;
        while (r + 1 < s.size() && s[r + 1] == s[l]) ++r;
        if (r + 1 < s.size() && s[l - 1] < s[l] && s[r + 1] < s[r] && s[l] >= h)
            candidates.push_back({static_cast<long long>((l + r) / 2), s[l]});
        l = r + 1;
    }
    std::sort(candidates.begin(), candidates.end(), [](const Peak& a, const Peak& b) {
        return a.value != b.value ? a.value > b.value : a.pos < b.pos;
    });
    std::set<long long> kept;
    for (const Peak& p : candidates) {
        const auto it = kept.lower_bound(p.pos - d + 1);
        if (it != kept.end() && *it <= p.pos + d - 1) continue;
        kept.insert(p.pos);
    }
    std::vector<long long> beats;
    for (long long p : kept) beats.push_back(p + static_cast<long long>((len - 1) / 2));
    std::cout << "beats " << beats.size() << '\n';
    for (std::size_t i = 0; i < beats.size(); ++i) std::cout << (i ? " " : "") << beats[i];
    std::cout << '\n';
    if (beats.size() < 2) {
        std::cout << "rate unknown\n";
        return 0;
    }
    const double rr = 1000.0 * static_cast<double>(beats.back() - beats.front()) / (static_cast<double>(beats.size() - 1) * fs);
    std::cout << std::fixed << std::setprecision(3) << "mean RR " << rr << " ms\n";
    std::cout << std::setprecision(1) << "rate " << 60000.0 / rr << " bpm\n";
}
```

```hint
This is the peak finder from the last lesson, run on the moving **sums** instead of the raw signal. Sums keep
everything exact: thresholding an average would compare floating-point numbers.
```

```hint
Convert positions only at the end: a peak at index `p` of `s` covers samples `p .. p+L-1`, whose middle is
`p + (L-1)/2`.
```

```stdin
250 2500 5 300 50
-6 -5 8 -4 -5 6 -8 1 -1 1 -8 2 -3 -6 6 6 8 4 -4 3 -1 -7 1 -8 6 2 1 2 7 -4 7 -2 -2 1 -7 -2 2 23 67 122 197 118 49 13 -7 -5 1 2 0 5 -4 2 6 5 -6 -3 -1 1 -5 -2 0 -3 -1 8 1 0 3 8 -5 8 -1 1 -3 -1 0 -4 -6 6 -6 6 8 -6 8 -7 -8 1 0 5 -6 -2 3 1 4 5 12 9 19 23 24 40 39 26 38 20 19 11 15 10 12 -4 10 2 8 8 -3 -3 -5 5 -1 6 0 -1 0 7 -1 7 0 -7 -2 -7 6 -3 2 -4 -8 7 5 8 6 0 -8 -6 -5 -3 -1 -4 -7 1 5 -7 2 8 0 7 -6 8 -3 4 0 -1 -3 7 6 -7 2 5 6 3 -2 -7 -4 7 -4 -4 6 8 -7 -8 -1 5 8 -4 -6 4 1 7 5 -6 -7 -1 1 0 -5 -1 5 6 -6 -1 3 1 2 -2 -7 -3 4 -7 2 -3 6 4 -2 4 4 -7 -2 5 3 -1 -3 -3 7 -2 4 -2 6 1 7 6 7 -3 7 18 64 135 194 113 50 18 0 -8 8 -3 0 8 4 -2 0 -5 3 -7 -4 3 -4 -1 -5 -8 2 4 6 -6 4 2 0 8 -7 1 4 -1 7 -7 -2 -4 8 -4 -7 -2 1 5 5 7 -4 8 0 3 8 7 1 6 12 23 26 23 35 42 38 33 26 28 25 20 10 4 -2 -5 9 -7 1 -6 -2 3 -5 3 -1 0 -6 5 -5 4 7 -7 7 4 2 1 7 0 -1 -3 4 -2 7 -3 3 -1 8 -6 2 5 -4 7 0 1 -8 4 -5 3 -6 4 0 -7 4 7 1 7 2 0 -6 -8 -7 3 2 3 1 0 -3 7 4 2 3 -8 -2 -6 -7 5 5 -6 0 -6 6 6 4 4 -7 -4 8 0 1 7 3 7 -8 -4 -2 0 -1 0 -1 -1 8 -8 4 -8 -1 7 -6 2 0 3 -5 -8 2 -2 4 -3 -2 -3 -3 2 7 1 3 5 1 3 7 -1 -1 3 2 -3 8 -4 -6 -6 -5 1 -5 6 8 7 -7 -3 5 7 13 63 130 204 128 54 15 0 3 2 -3 2 -2 -4 5 -4 0 -3 -4 -2 4 1 -1 -3 -8 7 -4 0 0 5 0 4 4 -4 -7 -3 -5 -7 -2 1 3 -5 4 2 -8 7 -3 3 -6 1 6 1 0 6 8 1 12 10 18 18 33 28 29 35 41 36 22 18 19 4 8 1 3 6 1 2 -1 -6 7 -2 3 0 -7 -4 -6 -8 1 -6 -8 -3 2 7 -4 -2 5 7 -7 5 3 4 -7 -2 0 0 -2 1 -1 6 -7 -3 -8 -3 -5 -6 0 3 -8 1 -6 8 6 -8 -2 -6 3 -8 8 0 -1 7 4 1 -5 7 4 5 0 -8 -8 -4 -1 2 4 3 8 0 3 6 3 1 0 -6 2 -5 0 2 -2 -3 -2 -7 -4 1 -2 -3 3 -5 -4 -4 3 3 -3 5 -8 -8 4 8 -7 4 -5 2 -2 -8 -3 2 -6 -5 2 5 7 -1 7 5 -3 0 -6 4 2 -3 3 28 52 126 204 113 48 18 6 5 8 -5 -5 6 5 6 5 4 8 -1 4 -7 8 -7 8 6 6 1 -7 -7 2 -4 6 2 0 2 -2 7 4 -7 -4 7 -5 -1 -3 -4 -5 -5 8 0 0 -6 -3 -6 4 3 13 11 18 15 14 32 29 41 35 33 25 22 28 24 11 2 12 -4 -4 -3 3 -3 -5 2 -7 3 -1 1 -5 5 -3 4 -8 6 7 -6 -6 -2 2 -2 5 4 -8 2 2 0 -2 -2 -3 -4 -3 6 -7 -4 0 -5 0 3 3 1 -2 -8 -6 -2 3 1 5 -2 -4 -6 0 5 3 5 0 6 -4 8 -5 -5 3 8 5 -1 7 -5 1 -5 1 -6 6 -1 7 4 -2 5 -1 6 -6 3 5 2 1 6 0 1 -8 -1 -8 5 3 -4 0 4 5 0 2 -5 -5 -5 6 -2 -6 3 -8 3 -8 3 -8 -4 7 -6 23 57 136 208 122 57 8 -1 -8 4 5 -1 -5 -7 -6 6 4 -2 8 -2 7 3 -4 8 4 -5 -6 -8 -3 0 7 -5 5 6 -4 -8 3 3 -8 -5 3 5 -5 -5 1 8 -5 -6 -1 -4 -6 8 9 3 4 8 7 11 22 28 20 29 40 32 29 37 23 17 25 8 4 13 0 7 -4 5 -8 -1 -4 -5 4 -3 1 8 -8 4 -5 7 1 -7 4 5 1 -6 -2 0 -5 5 2 7 -2 -4 8 -5 4 1 0 0 -1 3 -6 5 7 4 3 5 2 6 -5 -7 1 8 -7 -3 8 4 2 4 -1 -5 3 -7 2 3 7 -1 8 8 7 -8 3 5 -5 -8 3 -1 3 3 1 -2 -7 2 -3 7 -5 8 3 -7 -6 -2 0 0 5 3 4 -6 1 -5 -6 4 -1 0 2 -7 2 -4 -4 1 1 -7 7 -7 4 -6 -4 2 -8 -2 -8 7 5 2 -6 -3 -6 6 -4 4 6 5 -5 6 2 -6 -5 3 -5 -5 4 1 -5 18 55 135 202 116 45 11 0 7 5 -7 5 4 -2 7 7 5 4 8 7 -5 -3 2 -2 -8 3 -3 3 4 8 4 6 6 3 -4 7 4 2 -6 7 -1 0 3 5 -7 0 -6 0 4 -1 -2 5 -5 -1 8 13 14 16 24 17 26 28 29 36 42 27 20 25 14 19 10 12 -1 8 4 1 -5 -1 -4 -2 -2 3 -5 -3 -2 -3 3 2 3 -5 1 0 -5 -1 3 -8 -3 0 1 1 0 -4 0 7 -6 0 -8 1 0 8 -4 4 -3 -4 -6 -3 0 1 -7 5 3 -1 7 6 3 3 -2 8 0 3 -1 -6 -5 -6 1 -8 -5 -5 -2 3 1 3 -4 -7 -6 -4 -8 5 -4 8 -6 5 8 -3 -6 8 3 7 -2 -5 5 -4 7 -2 -6 7 -8 -6 -4 1 0 2 -1 0 -4 -4 5 -8 7 2 -3 -6 8 -3 -7 -5 -5 1 1 -8 5 -7 -4 -3 8 -6 -8 3 -6 -2 4 -1 5 23 62 129 203 124 42 14 0 -7 3 8 2 8 3 6 -1 5 -3 -2 -4 -2 0 6 7 -1 2 -3 -1 0 8 0 -8 -3 1 -1 -6 1 8 2 -2 -7 -1 -6 -6 8 -1 6 -2 -7 5 -4 3 4 -4 -3 9 4 17 16 24 25 35 35 29 41 23 20 29 10 16 2 10 0 -2 -5 -2 -3 7 -1 2 2 -4 -4 -4 2 -7 -2 -1 -4 -1 6 3 3 -5 0 -4 -6 -3 3 -7 -5 1 2 -3 -5 0 8 8 6 8 0 -6 -6 -1 -8 -6 1 8 -3 -3 2 -5 1 7 6 3 7 6 -7 -2 -4 7 -8 6 4 -7 1 -3 -7 -3 4 -2 -8 -8 -1 5 7 -6 6 -8 -3 2 -8 -3 1 -7 2 0 3 7 0 2 -3 3 -4 5 5 6 0 2 7 -1 -3 6 8 1 -3 2 -1 4 -3 2 1 -5 -8 3 7 -5 7 8 4 -8 7 4 0 7 6 -7 -6 2 7 7 -7 -4 -8 0 26 53 124 200 113 49 19 -7 0 -2 8 -5 5 3 -7 -6 7 7 -4 1 2 8 8 2 -2 -2 6 1 -4 -1 0 1 -3 -5 7 1 -1 -7 -8 8 2 7 4 -6 -3 -5 0 1 4 1 0 -3 1 -2 -4 10 13 16 9 22 34 38 33 39 37 24 19 19 24 11 7 0 -1 10 6 2 6 0 -3 -8 0 -5 2 2 -7 -8 1 1 6 -7 2 -5 0 -2 8 7 -6 -7 -5 -7 7 8 -1 1 -2 3 -1 5 2 4 -6 2 -7 3 1 8 5 -2 5 -1 7 -6 -5 5 5 7 5 8 0 5 -8 8 -6 -2 -3 -7 -4 -3 0 2 0 -7 -7 6 -7 5 -5 7 -2 0 -7 -6 -8 0 6 6 -4 5 7 -1 4 -1 5 -7 -6 -4 -1 -7 7 4 -8 4 -6 4 6 -5 -2 -1 7 2 -5 2 1 -8 -1 8 5 4 -2 0 -7 -6 0 6 -2 23 65 128 206 125 52 13 -8 5 1 -6 6 7 6 4 8 4 -6 -1 1 -1 6 5 -2 1 -1 -6 2 4 -8 5 3 5 0 -6 4 -1 4 1 -2 5 -7 7 -7 -2 4 -6 2 3 7 0 0 6 -1 -5 1 10 20 9 22 29 39 41 37 31 38 34 23 22 8 3 -2 9 8 9 6 -8 1 3 5 -7 -6 -8 1 -3 3 -2 4 0 -4 3 8 -8 3 4 4 -4 1 -1 -2 -3 -8 -5 -6 -8 -2 0 -8 7 -7 -8 1 2 -2 3 2 2 -2 7 2 -8 6 1 8 3 -1 -1 2 -4 2 6 5 -3 -3 -3 7 3 3 -2 2 -1 7 3 -7 -1 7 -7 -6 -8 -5 2 -7 3 7 4 -6 -5 5 -8 -3 0 -7 -4 2 -7 6 1 -1 -8 3 -1 3 -8 -1 1 1 0 -8 -8 3 1 5 -3 0 -3 -5 -3 -5 7 8 -2 21 66 138 199 125 54 18 8 0 6 6 8 -1 1 -8 1 1 4 -7 -7 6 1 8 -2 3 6 3 6 -6 4 8 -1 -2 -6 -5 -1 2 5 8 1 -7 1 8 3 -6 -5 -8 -4 4 -5 6 5 -6 -1 -3 11 7 19 15 28 29 23 26 34 32 25 26 23 19 9 16 0 0 2 -1 -1 -3 -7 3 -7 -4 -2 -8 -3 7 2 0 -3 2 -5 -8 -7 1 4 0 4 -3 5 7 -7 -1 0 0 -2 -6 -6 0 -3 -1 4 1 -5 4 2 7 -8 -7 5 7 4 -5 8 0 -7 -5 -8 3 3 2 4 -4 -3 -2 8 -8 7 -1 6 -2 7 -7 -6 -7 -4 -2 4 6 -1 5 4 -3 3 -7 3 -6 -4 0 -3 -7 -8 -1 4 -4 -6 -7 -4 2 -7 -5 -1 1 -3 -2 6 -5 5 -2 -6 8 -3 -6 -3 4 5 -4 4 8 15 64 122 207 121 43 7 -2 2 -8 5 4 1 1 -4 -3 4 3 -5 -7 0 1 1 1 -1 -5 -3 4 2 0 -5 -5 5 3 0 -1 7 0 -4 0 4 7 -6 -4 -7 5 0 -2 2 4 -2 0 7 -6 3 2 11 20 15 22 25 35 36 27 29 23 19 24 17 19 16 -3 -3 7 0 7 -3 6 7 5 0 2 4 -1 2 6 -4 -2 -4 -3 -7 5 5 -3 -2 3 -7 3 -5 -7 -4 6 0 0 6 3 -5 -7 -8 7 -1 -5 -8 -3 -6 -3 3 -4 -6 3 -5 3 3 5 -1 -7 2 1 6 1 5 6 -2 -8 6 7 0 7 8 -3 8 0 -7 -4 3 3 -5 1 -6 6 8 5 0 4 7 4 7 3 -6 -5 -7 4 -6 -4 6 -4 5 -5 -1 -4 6 1 1 3 4 -2 -8 -8 -3 7 -4 -4 -3 -4 -5 -6 -4 -2 2 6 -3 -7 1 -7 2 -4 5 -6 -5 -7 2 7 4 -2 -7 -3 7 7 1 1 5 -2 -6 25 57 136 197 122 43 20 -7 8 -1 -4 8 1 -1 -3 8 2 -3 0 -1 2 5 -1 6 -6 -5 8 -5 -1 -3 -1 5 7 7 3 -2 3 -6 -3 -1 -1 -4 -6 8 8 5 5 -1 3 5 3 -5 1 5 9 8 8 8 18 26 20 31 38 37 29 28 28 26 12 8 16 -1 3 9 0 -5 -6 3 7 -2 1 5 0 1 7 -8 -2 2 7 -2 -8 -5 5 -6 -6 -8 -1 6 6 7 2 2 -7 8 5 6 3 0 -4 3 -5 -4 2 -6 -3 -5 8 -6 -3 5 -3 1 2 1 1 -6 6 -7 7 -4 2 -5 -3 8 8 5 8 6 -6 -4 -7 -3 1 -5 6 -4 6 -3 0 2 -5 2 5 -8 7 4 -6 -2 -6 3 0 -3 5 2 8 -2 5 6 -7 0 -7 6 -5 -4 -2 7 -8 -2 4 -3 7 6 -3 7 -2 -5 3 -3 5 -1 -6 -8 7 -4 3 -6 -1 1 23 65 136 192 126 53 21 8 2 -4 -4 -7 8 4 3 -7 -6 5 -1 3 -8 -6 2 -1 3 -5 1 -4 -7 4 2 -3 -3 -5 2 -8 6 -1 -3 -6 -2 -2 4 2 7 -6 1 -7 6 7 3 -6 8 -3 3 -1 9 14 25 17 24 33 32 34 29 37
```

```expected
beats 13
40 234 447 646 833 1044 1247 1453 1648 1839 2026 2239 2437
mean RR 799.000 ms
rate 75.1 bpm
```

```stdin
100 12 1 5 3
0 9 0 0 0 9 0 0 0 9 0 0
```

```expected
beats 3
1 5 9
mean RR 40.000 ms
rate 1500.0 bpm
```

```stdin
100 5 5 0 1
1 2 3 2 1
```

```expected hidden
beats 0

rate unknown
```

```stdin
250 14 3 10 2
0 0 5 5 5 0 0 0 4 9 4 0 0 0
```

```expected hidden
beats 2
3 9
mean RR 24.000 ms
rate 2500.0 bpm
```

```stdin
360 20 2 15 6
0 10 10 0 0 0 0 9 9 0 0 10 10 0 0 0 0 9 9 0
```

```expected hidden
beats 3
1 11 17
mean RR 22.222 ms
rate 2700.0 bpm
```
:::
