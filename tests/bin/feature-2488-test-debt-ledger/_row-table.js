"use strict";
// Private data of ../feature-2488-test-debt-ledger.js: the fixture test files and the rows checked against them.
const UNIT_FILES = {
  "tests/bin/u.sh": '. "$(dirname "${BASH_SOURCE[0]}")/shared.sh"\ncase_begin plain "x"\n  case_begin "M1: two, words" "x"\n' +
    'case_begin "row-$i" "x"\ncase_begin "$any" "x"\n# case_begin commented "x"\n',
  "tests/bin/u/frag.sh": "case_begin in-fragment x\n",
  "tests/bin/shared.sh": "case_begin in-sourced x\n",
  "tests/bin/other.sh": "case_begin elsewhere x\n",
  "tests/bin/n.js": 'require("./n-parts");\ncaseBegin("marker", "x");\ndescribe("group", () => {\n  test("inner: says \\"hi\\"", f);\n' +
    '  it(`row ${i} ok`, f);\n});\n// test("commented", f);\n// require("./n-unloaded");\n/*\ntest("blocked", f);\n*/\n',
  "tests/bin/n-parts.js": "test('in required', f);\n",
  "tests/bin/n-unloaded.js": "test('in a commented require', f);\n",
  "tests/bin/nest.js": 'describe("A", () => {\n  describe("B > b", () => {\n    test("x", f);\n  });\n  test("own", f);\n});\n' +
    'describe("C", () => {\n  test("y", f);\n});\ncaseBegin("m", "x");\nfor (const v of vs) {\n  test("looped", f);\n}\n',
  "tests/bin/p.Tests.ps1": "Describe 'conf.ps1 matrix' -Tag 'x' {\n  Context \"with .env\" {\n    It \"exits for '<v>'\" -TestCases $c { }\n  }\n" +
    "  # It 'commented' { }\n}\n",
  "tests/bin/nest.Tests.ps1": "Describe 'A'\n{\n  Context 'c1' {\n    It 'x' { }\n  }\n  Context 'c2' {\n    It 'z' { }\n  }\n}\n" +
    "Describe 'B' {\n  It 'y' { }\n}\n",
  "tests/bin/test_q.py": "def test_one(tmp_path):\n    pass\n# def test_commented():\n",
  "tests/bin/test_n.py": "class TestA:\n    def test_x(self):\n        pass\n\nclass TestB:\n    def test_y(self):\n        def test_inner():\n            pass\n\n" +
    "class Helper:\n    def test_hidden(self):\n        pass\n\ndef test_free():\n    pass\n",
  "tests/bin/test_p.py": 'import pytest\n\n' + '@pytest.mark.parametrize(\n    "v",\n    ["a-1"],\n)\ndef test_marked(v):\n    pass\n\n' +
    "@pytest.fixture(params=[1, 2])\ndef num(request):\n    return request.param\n\n" + "@pytest.fixture\ndef twice(num):\n    return num * 2\n\n" +
    "def test_fixture(twice):\n    pass\n\ndef test_plain():\n    pass\n\n" +
    '@pytest.mark.parametrize("v", [1])\nclass TestM:\n    def test_in(self, v):\n        pass\n',
  "tests/gen/conftest.py": "def pytest_generate_tests(metafunc):\n    pass\n",
  "tests/gen/test_g.py": "def test_generated(v):\n    pass\n",
};
const py = (file, id) => [`tests/${file}`, `tests/${file}::${id}`];
const ROW_TABLE = [
  ["accept", "a bash marker", "tests/bin/u.sh", "plain"],
  ["accept", "a bash marker with spaces", "tests/bin/u.sh", "M1: two, words"],
  ["accept", "a bash marker with a run-time part", "tests/bin/u.sh", "row-7"],
  ["accept", "a marker in the <stem>/ folder", "tests/bin/u.sh", "in-fragment"],
  ["accept", "a marker in a sourced file", "tests/bin/u.sh", "in-sourced"],
  ["accept", "a js marker", "tests/bin/n.js", "marker"],
  ["accept", "a node:test name", "tests/bin/n.js", 'inner: says "hi"'],
  ["accept", "a describe > test name with a run-time part", "tests/bin/n.js", "group > row 3 ok"],
  ["accept", "a node:test name in a required file", "tests/bin/n.js", "in required"],
  ["accept", "a Describe.Context.It name with a -TestCases value", "tests/bin/p.Tests.ps1", "conf.ps1 matrix.with .env.exits for 'no'"],
  ["accept", "a pytest name", ...py("bin/test_q.py", "test_one")],
  ["accept", "the (file) pin", "tests/bin/u.sh", "(file)"],
  ["accept", "a long row of a nested file", "tests/bin/u/frag.sh", "(file)", "long"],
  ["reject", "a missing file", "tests/bin/gone.sh", "(file)"],
  ["reject", "a missing nested file of a long row", "tests/bin/u/gone.sh", "(file)", "long"],
  ["reject", "an xfail row of a nested file", "tests/bin/u/frag.sh", "(file)"],
  ["reject", "a heavy row of a nested file", "tests/bin/u/frag.sh", "(file)", "heavy"],
  ["reject", "an undeclared case", "tests/bin/u.sh", "no-such-case"],
  ["reject", "part of a declared name", "tests/bin/u.sh", "M1"],
  ["reject", "a case only an unrelated file declares", "tests/bin/u.sh", "elsewhere"],
  ["reject", "a case only in a bash comment", "tests/bin/u.sh", "commented"],
  ["reject", "a case only in a js line comment", "tests/bin/n.js", "commented"],
  ["reject", "a case only behind a commented require", "tests/bin/n.js", "in a commented require"],
  ["reject", "a case only in a js block comment", "tests/bin/n.js", "blocked"],
  ["reject", "a case only in a PowerShell comment", "tests/bin/p.Tests.ps1", "conf.ps1 matrix.commented"],
  ["reject", "a joined name with one undeclared part", "tests/bin/n.js", "group > nothing"],
  ["reject", "a pytest function only in a comment", ...py("bin/test_q.py", "test_commented")],
  ["reject", "a pytest name under another path", "tests/bin/test_q.py", "tests/bin/other.py::test_one"],

  ["accept", "a js chain whose middle name holds the separator", "tests/bin/nest.js", "A > B > b > x"],
  ["accept", "a js test after a nested describe closed", "tests/bin/nest.js", "A > own"],
  ["accept", "the second describe's own test", "tests/bin/nest.js", "C > y"],
  ["reject", "a js test of a sibling describe", "tests/bin/nest.js", "A > y"],
  ["reject", "a js chain that skips a level", "tests/bin/nest.js", "A > x"],
  ["reject", "a js chain under a test that opens no block", "tests/bin/nest.js", "A > own > x"],
  ["reject", "a js chain under a marker", "tests/bin/nest.js", "m > looped"],
  ["accept", "a Pester chain with a brace on its own line", "tests/bin/nest.Tests.ps1", "A.c1.x"],
  ["accept", "a Pester chain in the second Context", "tests/bin/nest.Tests.ps1", "A.c2.z"],
  ["reject", "a Pester It of a sibling Context", "tests/bin/nest.Tests.ps1", "A.c1.z"],
  ["reject", "a Pester It of a sibling Describe", "tests/bin/nest.Tests.ps1", "A.y"],
  ["accept", "a pytest class method", ...py("bin/test_n.py", "TestA::test_x")],
  ["accept", "a module function after classes", ...py("bin/test_n.py", "test_free")],
  ["reject", "a method of a sibling class", ...py("bin/test_n.py", "TestA::test_y")],
  ["reject", "a method without its class", ...py("bin/test_n.py", "test_x")],
  ["reject", "a module function under a class", ...py("bin/test_n.py", "TestB::test_free")],
  ["reject", "a def nested in a test", ...py("bin/test_n.py", "TestB::test_y::test_inner")],
  ["reject", "a method of an uncollected class", ...py("bin/test_n.py", "test_hidden")],

  ["reject", "a suffix on a function that is not parametrized", ...py("bin/test_q.py", "test_one[a-1]")],
  ["reject", "a suffix on a plain function beside parametrized ones", ...py("bin/test_p.py", "test_plain[a-1]")],
  ["accept", "a parametrize-marked function", ...py("bin/test_p.py", "test_marked[a-1]")],
  ["accept", "a function using a parametrized fixture through another", ...py("bin/test_p.py", "test_fixture[2]")],
  ["accept", "a method of a parametrize-marked class", ...py("bin/test_p.py", "TestM::test_in[1]")],
  ["accept", "a function under a conftest pytest_generate_tests", ...py("gen/test_g.py", "test_generated[a]")],
];

module.exports = { UNIT_FILES, ROW_TABLE };
