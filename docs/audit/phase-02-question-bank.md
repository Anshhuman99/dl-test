# Phase 2: Question Bank & Exam Management Audit

## 1. Overview
Phase 2 empowers educators with institutional-grade authoring workflows: persistent and reusable question repositories (`question_banks`), topic and difficulty taxonomy, fast question search, CSV question import and export, reusable exam templates (`exam_templates`), and zero-loss exam cloning.

## 2. Implemented Features
1. **Reusable Question Banks (`question-bank-service.ts`):**
   - Tables: `question_banks`, `bank_questions`, `bank_question_options`.
   - Multi-tenant question repository scoped by `institution_id`.
   - Creation, inspection, listing, and deletion with subject and keyword search.
2. **Pedagogical Taxonomy & Filtering:**
   - Question taxonomy: `subject`, `topic`, and `difficulty` (`EASY`, `MEDIUM`, `HARD`).
   - Validation ensures each bank question contains between 2 and 4 options with exactly one correct option.
   - Dynamic search query by topic substring, difficulty level, and text keyword.
3. **CSV Question Ingestion & Export Engine:**
   - Import questions via standard CSV header format:
     `text,marks,topic,difficulty,option_a,option_b,option_c,option_d,correct_option`
   - Automated option parsing and correct answer association.
   - Fast CSV export route for offline archival and curriculum transfer.
4. **Exam Templating (`exam_templates` table):**
   - Configurable blueprints storing default exam duration, marks, negative marking, pass percentages, department/batch targets, and letter grading scale JSON (`A`, `B`, `C`, `D`).
5. **Exam Cloning & Versioning:**
   - One-click duplication of published or draft exams into new draft exams (`POST /api/teacher/exams/[examId]/clone`).
   - Atomically duplicates all exam properties, question sequences, point allocations, and answer choices.
   - Anti-IDOR enforcement prevents cross-tenant exam duplication.

## 3. Security & Anti-Leakage
- Student APIs cannot query `question_banks` or `bank_questions`.
- Only `TEACHER` and `ADMIN` roles within the authenticated institution can author, export, or clone question banks and exams.

## 4. Test Verification
- Test file: `web/src/tests/v03-question-bank.test.ts`
- 12 comprehensive automated test cases covering Question Bank CRUD, Bank Question Taxonomy, CSV Import/Export, Exam Templates, and Full Exam Cloning.
- Result: 12 / 12 tests passed.
