---
title: Type Traits from Scratch
summary: Templates as compile-time functions, the ::type / ::value conventions, writing is_same, remove_cvref, conditional and enable_if yourself, recursion and pattern matching with partial specialization, and lazy evaluation.
---

## Templates are functions that run in the compiler

Foundations used type traits from `<type_traits>` as black boxes. Experts write their own, and the first
step is to see a class template for what it is: a **function evaluated at compile time**, whose arguments
are types (or constants) and whose result is a nested member.

| Ordinary function | Metafunction |
| --- | --- |
| `int abs(int x)` | `template <class T> struct remove_const` |
| argument `x` | template argument `T` |
| `return x < 0 ? -x : x;` | `using type = ...;` or `static constexpr bool value = ...;` |
| call: `abs(-3)` | "call": `remove_const<const int>::type` |
| `if` / `switch` | partial specialization (pattern matching) |
| loops | recursion |

Two result conventions are universal:

- a metafunction that computes a **type** exposes it as a nested `type`, and gets an alias template
  helper with a `_t` suffix;
- one that computes a **value** exposes `static constexpr ... value`, and gets a variable template helper
  with a `_v` suffix.

```cpp run
#include <iostream>

// A "type function": T -> T without top-level const.
template <typename T> struct remove_const          { using type = T; };   // general case
template <typename T> struct remove_const<const T> { using type = T; };   // pattern: const T
template <typename T> using remove_const_t = typename remove_const<T>::type;

// A "value function": (A, B) -> bool.
template <typename A, typename B> struct is_same       { static constexpr bool value = false; };
template <typename A>             struct is_same<A, A> { static constexpr bool value = true; };
template <typename A, typename B> constexpr bool is_same_v = is_same<A, B>::value;

static_assert(is_same_v<remove_const_t<const int>, int>);
static_assert(is_same_v<remove_const_t<int>, int>);
static_assert(!is_same_v<remove_const_t<const int*>, int*>);   // the pointer itself isn't const
static_assert(is_same_v<remove_const_t<int* const>, int*>);

int main() {
    std::cout << std::boolalpha
              << is_same_v<int, int> << ' '
              << is_same_v<int, const int> << ' '
              << is_same_v<remove_const_t<const double>, double> << '\n';
}
```

```output
true false true
```

The **primary template** is the default case. Each **partial specialization** is a pattern; the compiler
picks the most specialized pattern that matches, deducing the pattern's parameters, exactly like a
`match` in a functional language. `is_same<A, A>` only matches when both arguments are the same type.

`static_assert` is the unit test framework of metaprogramming: the tests run every time you compile, cost
nothing at run time, and a failure stops the build. Notice the third assertion: `const int*` is a
*pointer to const int*; the `const` is not at the top level, so there is nothing to remove.

## `integral_constant`: values as types

Writing `static constexpr bool value = ...` in every trait gets old. The standard library wraps a value in
a type:

```cpp
template <class T, T v>
struct integral_constant {
    static constexpr T value = v;
    using value_type = T;
    using type = integral_constant;                       // a metafunction returning itself
    constexpr operator T() const noexcept { return v; }   // usable as a value at run time
};
using true_type  = integral_constant<bool, true>;
using false_type = integral_constant<bool, false>;
```

Traits then **inherit** their answer, which is shorter and also gives you a *type* to dispatch on (the
next lesson uses `true_type`/`false_type` as tags):

```cpp
template <class T> struct is_pointer : std::false_type {};
template <class T> struct is_pointer<T*> : std::true_type {};
template <class T> struct is_pointer<T* const> : std::true_type {};          // cv-qualified pointers
template <class T> struct is_pointer<T* volatile> : std::true_type {};       // are pointers too
template <class T> struct is_pointer<T* const volatile> : std::true_type {};
```

The cv-qualified specializations are the kind of detail that separates a correct trait from an almost
correct one. (The standard library implements this as `is_pointer_helper<remove_cv_t<T>>`.)

## Composing metafunctions

`remove_cvref` (C++20) is a composition. Write the parts, then combine them:

```cpp run
#include <iostream>
#include <type_traits>

template <class T> struct remove_reference      { using type = T; };
template <class T> struct remove_reference<T&>  { using type = T; };
template <class T> struct remove_reference<T&&> { using type = T; };

template <class T> struct remove_cv                   { using type = T; };
template <class T> struct remove_cv<const T>          { using type = T; };
template <class T> struct remove_cv<volatile T>       { using type = T; };
template <class T> struct remove_cv<const volatile T> { using type = T; };

template <class T>
struct remove_cvref {
    using type = typename remove_cv<typename remove_reference<T>::type>::type;   // reference first!
};
template <class T> using remove_cvref_t = typename remove_cvref<T>::type;

static_assert(std::is_same_v<remove_cvref_t<const int&>, int>);
static_assert(std::is_same_v<remove_cvref_t<volatile int&&>, int>);
static_assert(std::is_same_v<remove_cvref_t<const int*&>, const int*>);   // const isn't top-level
static_assert(std::is_same_v<remove_cvref_t<int[3]>, int[3]>);           // no decay, unlike std::decay

int main() { std::cout << "all remove_cvref tests passed at compile time\n"; }
```

```output
all remove_cvref tests passed at compile time
```

Order matters: in `const int&`, the `const` is "inside" the reference (a reference to const int). Removing
cv first would do nothing, because a reference type itself is never cv-qualified.

> **Note:** `typename` before `remove_cv<...>::type` tells the compiler that a **dependent** name (one that
> depends on a template parameter) is a type. Inside templates you need it on every `Dependent::type`;
> the `_t` aliases exist mostly to hide this noise. C++20 relaxed the rule in some contexts (alias
> declarations, return types), but writing it is never wrong.

## Branching: `conditional`

The type-level `?:` is a two-line metafunction:

```cpp
template <bool B, class T, class F> struct conditional              { using type = T; };
template <class T, class F>         struct conditional<false, T, F> { using type = F; };
template <bool B, class T, class F> using conditional_t = typename conditional<B, T, F>::type;

// pick the smallest unsigned type that can hold N
template <unsigned long long N>
using uint_for = conditional_t<(N <= 0xFF), unsigned char,
                 conditional_t<(N <= 0xFFFF), unsigned short,
                 conditional_t<(N <= 0xFFFFFFFF), unsigned int, unsigned long long>>>;

static_assert(sizeof(uint_for<200>) == 1 && sizeof(uint_for<70000>) == 4);
```

### Lazy evaluation

Unlike `?:`, `conditional` is **eager**: both branches are full types, so anything you write in either
branch is instantiated, even the one not chosen. If a branch is only *valid* when chosen, that's a
compile error:

```cpp compile-error
#include <type_traits>

template <class T> struct element_of { using type = typename T::value_type; };

template <class T>
using elem_or_self = std::conditional_t<std::is_class_v<T>,
                                        typename element_of<T>::type,   // instantiated even for int!
                                        T>;

int main() { elem_or_self<int> x = 0; return x; }   // error: 'int' is not a class, struct, or union type
```

The fix is to choose between **metafunctions**, not their results, and ask for `::type` only after
choosing. A tiny `type_identity` (C++20 has `std::type_identity`) wraps the plain branch:

```cpp
template <class T>
using elem_or_self = typename std::conditional_t<std::is_class_v<T>,
                                                 element_of<T>,              // not yet instantiated
                                                 std::type_identity<T>>::type;
```

Naming `element_of<int>` as a template argument doesn't instantiate its body; only `::type` does.

## `enable_if`: a metafunction with no result

`enable_if` is the strangest trait: when the condition is false, it has **no** `type` member at all.

```cpp
template <bool B, class T = void> struct enable_if {};                  // no 'type'
template <class T>                struct enable_if<true, T> { using type = T; };
template <bool B, class T = void> using enable_if_t = typename enable_if<B, T>::type;
```

Asking for `enable_if_t<false>` is an error, and in the right place that "error" is exactly what you want:
in a function template's signature it makes the template silently drop out of overload resolution. That
mechanism, SFINAE, is the next lesson.

## Recursion: computing over structure

Metafunctions loop by recursion, with a specialization as the base case. `rank` counts array dimensions:

```cpp run
#include <cstddef>
#include <iostream>

template <class T> struct rank { static constexpr std::size_t value = 0; };   // base case
template <class T> struct rank<T[]> { static constexpr std::size_t value = 1 + rank<T>::value; };
template <class T, std::size_t N> struct rank<T[N]> { static constexpr std::size_t value = 1 + rank<T>::value; };

template <class T> struct remove_all_extents { using type = T; };
template <class T> struct remove_all_extents<T[]> : remove_all_extents<T> {};
template <class T, std::size_t N> struct remove_all_extents<T[N]> : remove_all_extents<T> {};

int main() {
    std::cout << rank<int>::value << ' ' << rank<int[3]>::value << ' '
              << rank<double[2][3][4]>::value << ' ' << rank<char[][8]>::value << '\n';
    std::cout << sizeof(remove_all_extents<double[2][3][4]>::type) << '\n';
}
```

```output
0 1 3 2
8
```

`remove_all_extents` recurses by **inheriting** from the recursive call: the derived struct gets the base
case's `type` member for free. It's a common, compact idiom.

For **value** computations, prefer `constexpr` functions (Foundations' compile-time module): they are
easier to read and faster to compile. Keep class templates for what only they can do: computing **types**
and pattern-matching on type structure.

:::quiz
Which `is_same_v` checks are `true`, given the `remove_cvref` from this lesson?

- [x] `is_same_v<remove_cvref_t<const int&&>, int>`
- [ ] `is_same_v<remove_cvref_t<const char*>, char*>`
- [x] `is_same_v<remove_cvref_t<int* const&>, int*>`
- [ ] `is_same_v<remove_cvref_t<int[2]>, int*>`

`remove_cvref` removes the reference, then the **top-level** cv-qualifiers. In `const char*` the `const`
qualifies the pointed-to `char`, not the pointer, so the type is unchanged. In `int* const&` the pointer
itself is const, so it becomes `int*`. Arrays don't decay (that's `std::decay`).
:::

:::quiz
Why does `std::conditional_t<false, typename T::type, int>` fail to compile for `T = int`, while
`std::is_class_v<T> ? 1 : 2`-style runtime code never has this problem?

- [ ] because `conditional_t` is evaluated at run time
- [x] because both branch types are formed before `conditional` chooses, and `int::type` is ill-formed
- [ ] because `conditional` requires both branches to be the same type
- [ ] it does compile; the false branch is ignored

Template arguments are evaluated (formed) before the template is instantiated, so every branch must be a
valid type. To be lazy, pass metafunctions (like `element_of<T>` or `std::type_identity<T>`) as the
branches and request `::type` after the choice.
:::

:::exercise Traits from scratch {easy}
Write these metafunctions yourself, without using anything from `<type_traits>`:

- `my_is_same<A, B>` with `::value`, and `my_is_same_v`;
- `my_remove_reference<T>` (handles `&` and `&&`), `my_remove_const<T>`, and `my_remove_cvref<T>`
  (references and top-level `const`; you may ignore `volatile`), each with `::type` and a `_t` alias;
- `my_conditional<B, T, F>` with `::type`, and `my_conditional_t`.

`main` (given) evaluates a fixed table of queries at compile time and, for each query name read from the
input, prints `NAME: true` or `NAME: false`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

template <typename A, typename B> struct my_is_same { static constexpr bool value = false; };
template <typename A, typename B> constexpr bool my_is_same_v = my_is_same<A, B>::value;

template <typename T> struct my_remove_reference { using type = T; };
template <typename T> using my_remove_reference_t = typename my_remove_reference<T>::type;

template <typename T> struct my_remove_const { using type = T; };
template <typename T> using my_remove_const_t = typename my_remove_const<T>::type;

template <typename T> struct my_remove_cvref { using type = T; };
template <typename T> using my_remove_cvref_t = typename my_remove_cvref<T>::type;

template <bool B, typename T, typename F> struct my_conditional { using type = T; };
template <bool B, typename T, typename F> using my_conditional_t = typename my_conditional<B, T, F>::type;

int main() {
    const std::map<std::string, bool> table = {
        {"same-int-int", my_is_same_v<int, int>},
        {"same-int-long", my_is_same_v<int, long>},
        {"same-int-constint", my_is_same_v<int, const int>},
        {"ref-lvalue", my_is_same_v<my_remove_reference_t<int&>, int>},
        {"ref-rvalue", my_is_same_v<my_remove_reference_t<int&&>, int>},
        {"ref-keeps-const", my_is_same_v<my_remove_reference_t<const int&>, const int>},
        {"const-top", my_is_same_v<my_remove_const_t<const double>, double>},
        {"const-pointee", my_is_same_v<my_remove_const_t<const char*>, const char*>},
        {"const-pointer", my_is_same_v<my_remove_const_t<char* const>, char*>},
        {"cvref-constref", my_is_same_v<my_remove_cvref_t<const int&>, int>},
        {"cvref-constrref", my_is_same_v<my_remove_cvref_t<const int&&>, int>},
        {"cvref-ptrref", my_is_same_v<my_remove_cvref_t<const int*&>, int*>},
        {"cond-true", my_is_same_v<my_conditional_t<true, int, double>, int>},
        {"cond-false", my_is_same_v<my_conditional_t<false, int, double>, double>},
        {"cond-nested", my_is_same_v<my_conditional_t<(sizeof(int) > 1), my_conditional_t<false, char, long>, void>, long>},
    };
    std::string q;
    while (std::cin >> q) std::cout << q << ": " << (table.at(q) ? "true" : "false") << '\n';
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

template <typename A, typename B> struct my_is_same { static constexpr bool value = false; };
template <typename A> struct my_is_same<A, A> { static constexpr bool value = true; };
template <typename A, typename B> constexpr bool my_is_same_v = my_is_same<A, B>::value;

template <typename T> struct my_remove_reference { using type = T; };
template <typename T> struct my_remove_reference<T&> { using type = T; };
template <typename T> struct my_remove_reference<T&&> { using type = T; };
template <typename T> using my_remove_reference_t = typename my_remove_reference<T>::type;

template <typename T> struct my_remove_const { using type = T; };
template <typename T> struct my_remove_const<const T> { using type = T; };
template <typename T> using my_remove_const_t = typename my_remove_const<T>::type;

template <typename T> struct my_remove_cvref { using type = my_remove_const_t<my_remove_reference_t<T>>; };
template <typename T> using my_remove_cvref_t = typename my_remove_cvref<T>::type;

template <bool B, typename T, typename F> struct my_conditional { using type = T; };
template <typename T, typename F> struct my_conditional<false, T, F> { using type = F; };
template <bool B, typename T, typename F> using my_conditional_t = typename my_conditional<B, T, F>::type;

int main() {
    const std::map<std::string, bool> table = {
        {"same-int-int", my_is_same_v<int, int>},
        {"same-int-long", my_is_same_v<int, long>},
        {"same-int-constint", my_is_same_v<int, const int>},
        {"ref-lvalue", my_is_same_v<my_remove_reference_t<int&>, int>},
        {"ref-rvalue", my_is_same_v<my_remove_reference_t<int&&>, int>},
        {"ref-keeps-const", my_is_same_v<my_remove_reference_t<const int&>, const int>},
        {"const-top", my_is_same_v<my_remove_const_t<const double>, double>},
        {"const-pointee", my_is_same_v<my_remove_const_t<const char*>, const char*>},
        {"const-pointer", my_is_same_v<my_remove_const_t<char* const>, char*>},
        {"cvref-constref", my_is_same_v<my_remove_cvref_t<const int&>, int>},
        {"cvref-constrref", my_is_same_v<my_remove_cvref_t<const int&&>, int>},
        {"cvref-ptrref", my_is_same_v<my_remove_cvref_t<const int*&>, int*>},
        {"cond-true", my_is_same_v<my_conditional_t<true, int, double>, int>},
        {"cond-false", my_is_same_v<my_conditional_t<false, int, double>, double>},
        {"cond-nested", my_is_same_v<my_conditional_t<(sizeof(int) > 1), my_conditional_t<false, char, long>, void>, long>},
    };
    std::string q;
    while (std::cin >> q) std::cout << q << ": " << (table.at(q) ? "true" : "false") << '\n';
}
```

```hint
Each trait is a primary template (the default answer) plus partial specializations for the patterns:
`my_is_same<A, A>`, `my_remove_reference<T&>` and `<T&&>`, `my_remove_const<const T>`,
`my_conditional<false, T, F>`.
```

```hint
`my_remove_cvref` is a composition: remove the reference first, then the const.
```

```stdin
same-int-int
same-int-long
ref-lvalue
const-top
cond-false
```

```expected
same-int-int: true
same-int-long: false
ref-lvalue: true
const-top: true
cond-false: true
```

```stdin
same-int-constint
ref-rvalue
ref-keeps-const
const-pointee
const-pointer
cvref-constref
cvref-constrref
cvref-ptrref
cond-true
cond-nested
```

```expected hidden
same-int-constint: false
ref-rvalue: true
ref-keeps-const: true
const-pointee: true
const-pointer: true
cvref-constref: true
cvref-constrref: true
cvref-ptrref: false
cond-true: true
cond-nested: true
```

```checks
mustnot <type_traits>|std::is_same|std::remove_|std::conditional|std::decay :: Write the traits yourself.
must my_is_same\s*<\s*(\w+)\s*,\s*\1\s*> :: Specialize my_is_same for two identical types.
```
:::

:::exercise Spell the type {medium}
C++ has no portable way to print a type's name (`typeid(T).name()` is mangled and drops references and
`const`). Write a metafunction-style function template `std::string type_name<T>()` that spells types in
plain English, built recursively with **partial specializations** of a helper class template:

| Type | Spelling |
| --- | --- |
| `int`, `char`, `double`, `bool`, `void` | `int`, `char`, `double`, `bool`, `void` |
| `const T` | `const ` + spelling of `T` |
| `T*` | `pointer to ` + spelling of `T` |
| `T&` / `T&&` | `lvalue reference to ` / `rvalue reference to ` + spelling of `T` |
| `T[N]` | `array of N ` + spelling of `T` |
| `T[]` | `array of unknown bound of ` + spelling of `T` |

So `const char*` is `pointer to const char` and `int* const&` is `lvalue reference to const pointer to
int`. Function templates can't be partially specialized, so put the cases in a class template
`Name<T>` with a `static std::string get()` and have `type_name` call it.

`main` (given) reads numbers and prints the spelling of the type with that number in its table.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>

template <typename T>
struct Name {
    static std::string get() { return "?"; }
};

template <typename T>
std::string type_name() { return Name<T>::get(); }

int main() {
    int k;
    while (std::cin >> k) {
        switch (k) {
            case 1: std::cout << type_name<int>() << '\n'; break;
            case 2: std::cout << type_name<const char*>() << '\n'; break;
            case 3: std::cout << type_name<int* const&>() << '\n'; break;
            case 4: std::cout << type_name<double[3][4]>() << '\n'; break;
            case 5: std::cout << type_name<bool&&>() << '\n'; break;
            case 6: std::cout << type_name<const void* const*>() << '\n'; break;
            case 7: std::cout << type_name<char (&)[8]>() << '\n'; break;
            case 8: std::cout << type_name<int (*)[2]>() << '\n'; break;
            case 9: std::cout << type_name<const int[]>() << '\n'; break;
            case 10: std::cout << type_name<double**&&>() << '\n'; break;
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>

template <typename T> struct Name;   // only the cases below are spelled

template <> struct Name<int>    { static std::string get() { return "int"; } };
template <> struct Name<char>   { static std::string get() { return "char"; } };
template <> struct Name<double> { static std::string get() { return "double"; } };
template <> struct Name<bool>   { static std::string get() { return "bool"; } };
template <> struct Name<void>   { static std::string get() { return "void"; } };

template <typename T> struct Name<const T> { static std::string get() { return "const " + Name<T>::get(); } };
template <typename T> struct Name<T*>  { static std::string get() { return "pointer to " + Name<T>::get(); } };
template <typename T> struct Name<T&>  { static std::string get() { return "lvalue reference to " + Name<T>::get(); } };
template <typename T> struct Name<T&&> { static std::string get() { return "rvalue reference to " + Name<T>::get(); } };
template <typename T, std::size_t N> struct Name<T[N]> {
    static std::string get() { return "array of " + std::to_string(N) + ' ' + Name<T>::get(); }
};
template <typename T> struct Name<T[]> {
    static std::string get() { return "array of unknown bound of " + Name<T>::get(); }
};
// An array of const elements is itself const-qualified, so const T and T[N] would both match it.
// These two more specialized patterns resolve the ambiguity.
template <typename T, std::size_t N> struct Name<const T[N]> {
    static std::string get() { return "array of " + std::to_string(N) + ' ' + Name<const T>::get(); }
};
template <typename T> struct Name<const T[]> {
    static std::string get() { return "array of unknown bound of " + Name<const T>::get(); }
};

template <typename T>
std::string type_name() { return Name<T>::get(); }

int main() {
    int k;
    while (std::cin >> k) {
        switch (k) {
            case 1: std::cout << type_name<int>() << '\n'; break;
            case 2: std::cout << type_name<const char*>() << '\n'; break;
            case 3: std::cout << type_name<int* const&>() << '\n'; break;
            case 4: std::cout << type_name<double[3][4]>() << '\n'; break;
            case 5: std::cout << type_name<bool&&>() << '\n'; break;
            case 6: std::cout << type_name<const void* const*>() << '\n'; break;
            case 7: std::cout << type_name<char (&)[8]>() << '\n'; break;
            case 8: std::cout << type_name<int (*)[2]>() << '\n'; break;
            case 9: std::cout << type_name<const int[]>() << '\n'; break;
            case 10: std::cout << type_name<double**&&>() << '\n'; break;
        }
    }
}
```

```hint
Full specializations (`template <> struct Name<int>`) are the base cases; partial specializations
(`template <typename T> struct Name<T*>`) peel off one layer and recurse into `Name<T>::get()`.
```

```hint
`double[3][4]` is an array of 3 arrays of 4 doubles, so the outermost layer is `[3]`: the pattern
`T[N]` matches with `T = double[4]` and `N = 3`.
```

```hint
Case 9 is a trap: `const int[]` matches both `const T` (an array of const is const-qualified) and `T[]`,
and neither pattern is more specialized, so the compiler reports an ambiguity. Add a specialization for
`const T[]` (and `const T[N]`) that is more specialized than both.
```

```stdin
1
2
3
4
```

```expected
int
pointer to const char
lvalue reference to const pointer to int
array of 3 array of 4 double
```

```stdin
5
6
7
8
```

```expected hidden
rvalue reference to bool
pointer to const pointer to const void
lvalue reference to array of 8 char
pointer to array of 2 int
```

```stdin
9
10
1
```

```expected hidden
array of unknown bound of const int
rvalue reference to pointer to pointer to double
int
```

```checks
must struct\s+Name\s*<\s*T\s*\*\s*> :: Add a partial specialization for pointers: Name<T*>.
must struct\s+Name\s*<\s*T\s*\[\s*N\s*\]\s*> :: Add a partial specialization for arrays of known bound.
mustnot typeid :: Build the name from the type's structure, not typeid.
```
:::
