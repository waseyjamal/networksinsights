import { describe, expect, it } from "vitest";
import { guessLanguage } from "./guess";
import type { LanguageId } from "./logic";

// Short pieces as people paste them. The last ones look like another language on purpose.
const SAMPLES: readonly (readonly [LanguageId, string])[] = [
  [
    "typescript",
    "export function countWords(text: string): number {\n  const words = text.trim();\n  return words.length;\n}",
  ],
  ["typescript", "interface User {\n  name: string;\n  age?: number;\n}"],
  ["typescript", "const load = async (id: number): Promise<User> => {\n  return api.get(id);\n};"],
  [
    "javascript",
    "const total = items.reduce((sum, item) => sum + item.price, 0);\nconsole.log(total);",
  ],
  [
    "javascript",
    "import React from 'react';\n\nexport default function App() {\n  return <h1>Hello</h1>;\n}",
  ],
  ["python", "def greet(name):\n    return f\"Hello {name}\"\n\nprint(greet('Ada'))"],
  ["python", "import pandas as pd\nfrom math import sqrt\n\nprint(sqrt(2))"],
  ["python", "class Dog:\n    def __init__(self, name: str) -> None:\n        self.name = name"],
  [
    "java",
    'public class Main {\n  public static void main(String[] args) {\n    System.out.println("Hi");\n  }\n}',
  ],
  [
    "csharp",
    'using System;\n\nclass Program {\n  static void Main() => Console.WriteLine("Hi");\n}',
  ],
  ["cpp", '#include <iostream>\n\nint main() {\n  std::cout << "Hi" << std::endl;\n}'],
  ["c", '#include <stdio.h>\n\nint main(void) {\n  printf("Hi\\n");\n  return 0;\n}'],
  ["go", 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("Hi")\n}'],
  ["go", "func Open(name string) (*File, error) {\n\tf, err := open(name)\n\treturn f, err\n}"],
  ["rust", 'fn main() {\n    let mut count = 0;\n    println!("{}", count);\n}'],
  ["kotlin", 'fun main() {\n    val name = "Ada"\n    println("Hi $name")\n}'],
  ["swift", 'func greet(name: String) -> String {\n    return "Hi \\(name)"\n}'],
  ["php", "<?php\nfunction add($a, $b) {\n  return $a + $b;\n}"],
  ["ruby", 'def greet(name)\n  puts "Hi #{name}"\nend'],
  ["ruby", "[1, 2].each do |n|\n  puts n\nend"],
  ["sql", "SELECT name, COUNT(*)\nFROM users\nGROUP BY name;"],
  ["sql", "create table users (\n  id integer primary key\n);"],
  ["css", ".card {\n  padding: 1rem;\n  color: red;\n}"],
  ["css", "a:hover { color: red; }"],
  ["xml", "<!doctype html>\n<html>\n<body>Hi</body>\n</html>"],
  ["xml", '<div class="card">\n  <p>Hi</p>\n</div>'],
  ["json", '{\n  "name": "demo",\n  "version": "1.0.0"\n}'],
  [
    "yaml",
    "name: CI\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test",
  ],
  ["bash", '#!/bin/bash\nfor f in *.txt; do\n  echo "$f"\ndone'],
  ["bash", 'git add .\ngit commit -m "First"\ngit push'],
  ["dockerfile", 'FROM node:22\nWORKDIR /app\nCOPY . .\nCMD ["node", "index.js"]'],
  ["diff", "diff --git a/a.txt b/a.txt\n@@ -1 +1 @@\n-old\n+new"],
  ["graphql", "query User {\n  user(id: 1) {\n    name\n  }\n}"],
  ["scala", 'object Main extends App {\n  println("Hi")\n}'],
  ["dart", "import 'package:flutter/material.dart';\n\nvoid main() => runApp(MyApp());"],
  ["powershell", "Get-ChildItem -Path C:\\ | Where-Object { $_.Length -gt 1MB }"],
  ["objectivec", "#import <Foundation/Foundation.h>\n\n@interface Dog : NSObject\n@end"],
];

describe("the language of a short piece of code", () => {
  it.each(SAMPLES)("%s: %j", (language, code) => {
    expect(guessLanguage(code)).toBe(language);
  });

  it("is not guessed from words that are no code", () => {
    for (const text of ["Dear Ada, let us meet at noon.", "one\ntwo\nthree", "12 + 30", ""])
      expect(guessLanguage(text)).toBeNull();
  });
});
