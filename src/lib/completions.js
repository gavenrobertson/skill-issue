// Autocompletion for the editor: C++ keywords, common standard library names, and a few snippets.
import { completeFromList, snippetCompletion, completeAnyWord } from '@codemirror/autocomplete';
import { cppLanguage } from '@codemirror/lang-cpp';

const KEYWORDS = `alignas alignof auto bool break case catch char char8_t char16_t char32_t class concept const consteval constexpr constinit
const_cast continue co_await co_return co_yield decltype default delete do double dynamic_cast else enum explicit export extern false
float for friend goto if inline int long mutable namespace new noexcept nullptr operator private protected public register
reinterpret_cast requires return short signed sizeof static static_assert static_cast struct switch template this thread_local
throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while override final`.split(/\s+/);

const STD = `cout cin cerr clog endl getline string string_view vector array map unordered_map set unordered_set multimap multiset
deque list forward_list stack queue priority_queue pair tuple make_pair make_tuple tie optional nullopt variant visit get holds_alternative
unique_ptr shared_ptr weak_ptr make_unique make_shared move forward swap sort stable_sort find find_if count count_if accumulate reduce
transform for_each copy copy_if remove remove_if erase erase_if reverse unique min max min_element max_element minmax_element clamp
lower_bound upper_bound binary_search equal_range iota fill all_of any_of none_of partial_sum next prev distance advance begin end size ssize
to_string stoi stol stoll stod stof format setw setprecision fixed setfill left right boolalpha hex dec oct numeric_limits size_t int64_t
uint64_t int32_t uint32_t function invoke ranges views istringstream ostringstream stringstream ifstream ofstream fstream runtime_error
logic_error invalid_argument out_of_range exception thread mutex lock_guard scoped_lock unique_lock atomic async future chrono span`.split(/\s+/);

const SNIPPETS = [
  snippetCompletion('#include <iostream>\n\nint main() {\n    ${}\n}', { label: 'main', detail: 'program skeleton', type: 'keyword' }),
  snippetCompletion('for (int ${i} = 0; ${i} < ${n}; ++${i}) {\n    ${}\n}', { label: 'fori', detail: 'counting for loop', type: 'keyword' }),
  snippetCompletion('for (const auto& ${x} : ${items}) {\n    ${}\n}', { label: 'forr', detail: 'range-based for', type: 'keyword' }),
  snippetCompletion('while (${condition}) {\n    ${}\n}', { label: 'while', detail: 'while loop', type: 'keyword' }),
  snippetCompletion('if (${condition}) {\n    ${}\n}', { label: 'if', detail: 'if block', type: 'keyword' }),
  snippetCompletion('class ${Name} {\npublic:\n    ${Name}() = default;\n\nprivate:\n    ${}\n};', { label: 'class', detail: 'class skeleton', type: 'keyword' }),
  snippetCompletion('struct ${Name} {\n    ${}\n};', { label: 'struct', detail: 'struct skeleton', type: 'keyword' }),
  snippetCompletion("std::cout << ${} << '\\n';", { label: 'cout', detail: 'print a line', type: 'function' }),
  snippetCompletion('#include <${iostream}>', { label: '#include', detail: 'include a header', type: 'keyword' }),
];

const list = [...SNIPPETS, ...KEYWORDS.map((label) => ({ label, type: 'keyword' })), ...STD.map((label) => ({ label, type: 'variable', detail: 'std' }))];

export const cppCompletions = [cppLanguage.data.of({ autocomplete: completeFromList(list) }), cppLanguage.data.of({ autocomplete: completeAnyWord })];

// Rust: keywords, common std names and macros, and snippets.
const RUST_KEYWORDS = `as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref
return self Self static struct super trait true type unsafe use where while`.split(/\s+/);

const RUST_STD = `String Vec VecDeque HashMap HashSet BTreeMap BTreeSet BinaryHeap Option Some None Result Ok Err Box Rc Arc Weak RefCell Cell
Mutex RwLock Cow Iterator IntoIterator FromIterator Clone Copy Debug Display Default PartialEq Eq PartialOrd Ord Hash From Into AsRef
Deref Drop Fn FnMut FnOnce Send Sync Sized usize isize u8 u16 u32 u64 u128 i8 i16 i32 i64 i128 f32 f64 bool char str
iter iter_mut into_iter map filter filter_map enumerate zip chain rev skip take step_by fold sum count collect windows chunks
len push pop insert remove contains get get_mut entry or_insert or_default unwrap expect unwrap_or unwrap_or_else ok_or
is_some is_none is_ok is_err as_ref as_mut clone to_string to_owned parse trim split split_whitespace lines chars bytes
read_to_string read_line stdin sort sort_by sort_by_key sort_unstable dedup retain extend with_capacity spawn join lock`.split(/\s+/);

const RUST_SNIPPETS = [
  snippetCompletion('fn main() {\n    ${}\n}', { label: 'main', detail: 'program skeleton', type: 'keyword' }),
  snippetCompletion('use std::io::Read;\n\nfn main() {\n    let mut input = String::new();\n    std::io::stdin().read_to_string(&mut input).unwrap();\n    ${}\n}', {
    label: 'mainin',
    detail: 'main reading all stdin',
    type: 'keyword',
  }),
  snippetCompletion('for ${i} in 0..${n} {\n    ${}\n}', { label: 'fori', detail: 'counting for loop', type: 'keyword' }),
  snippetCompletion('for ${x} in &${items} {\n    ${}\n}', { label: 'forr', detail: 'loop over a collection', type: 'keyword' }),
  snippetCompletion('match ${value} {\n    ${pattern} => ${},\n    _ => {}\n}', { label: 'match', detail: 'match expression', type: 'keyword' }),
  snippetCompletion('fn ${name}(${}) -> ${T} {\n    \n}', { label: 'fn', detail: 'function', type: 'keyword' }),
  snippetCompletion('struct ${Name} {\n    ${}\n}', { label: 'struct', detail: 'struct', type: 'keyword' }),
  snippetCompletion('impl ${Name} {\n    ${}\n}', { label: 'impl', detail: 'impl block', type: 'keyword' }),
  snippetCompletion('println!("${}");', { label: 'println', detail: 'print a line', type: 'function' }),
];

const rustList = [
  ...RUST_SNIPPETS,
  ...RUST_KEYWORDS.map((label) => ({ label, type: 'keyword' })),
  ...RUST_STD.map((label) => ({ label, type: 'variable', detail: 'std' })),
  ...'println print eprintln format vec assert assert_eq panic write writeln matches todo unreachable'
    .split(' ')
    .map((m) => ({ label: `${m}!`, type: 'function', detail: 'macro' })),
];

/** Rust completions, given rustLanguage (passed in so the Rust grammar loads only with the editor). */
export const rustCompletions = (rustLanguage) => [rustLanguage.data.of({ autocomplete: completeFromList(rustList) }), rustLanguage.data.of({ autocomplete: completeAnyWord })];
