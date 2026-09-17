import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { getDatabasePool, closeDatabasePool } from '@/lib/db';
import {
  seedDatabase,
  USER_TEACHER_A_ID,
  USER_TEACHER_B_ID,
} from '@/lib/db-schema';
import { createSession } from '@/lib/auth';
import {
  GET as getQuestionBanksHandler,
  POST as createQuestionBankHandler,
} from '@/app/api/teacher/question-banks/route';
import {
  GET as getQuestionBankDetailsHandler,
  DELETE as deleteQuestionBankHandler,
} from '@/app/api/teacher/question-banks/[bankId]/route';
import {
  GET as getBankQuestionsHandler,
  POST as addBankQuestionsHandler,
} from '@/app/api/teacher/question-banks/[bankId]/questions/route';
import { GET as exportQuestionsHandler } from '@/app/api/teacher/question-banks/[bankId]/export/route';
import { POST as cloneExamHandler } from '@/app/api/teacher/exams/[examId]/clone/route';
import {
  GET as getTemplatesHandler,
  POST as createTemplateHandler,
} from '@/app/api/teacher/templates/route';

describe('v0.3 Phase 2: Question Bank & Exam Authoring', () => {
  let pool: Pool;
  let teacherTokenA: string;
  let teacherTokenB: string;
  let createdBankId: string;

  beforeAll(async () => {
    pool = getDatabasePool();
    await seedDatabase(pool);

    teacherTokenA = await createSession(USER_TEACHER_A_ID, pool);
    teacherTokenB = await createSession(USER_TEACHER_B_ID, pool);
  });

  afterAll(async () => {
    await closeDatabasePool();
  });

  function makeReq(
    method: string,
    url: string,
    token?: string,
    body?: unknown,
    contentType = 'application/json'
  ): NextRequest {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body !== undefined) {
      headers['Content-Type'] = contentType;
    }

    return new NextRequest(url, {
      method,
      headers,
      body: contentType === 'text/csv' ? (body as string) : body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  describe('Question Bank CRUD', () => {
    it('creates a new question bank with subject and title', async () => {
      const req = makeReq('POST', 'http://localhost:3000/api/teacher/question-banks', teacherTokenA, {
        title: 'Thermodynamics & Heat Transfer',
        description: 'Comprehensive mechanical engineering question repository',
        subject: 'Mechanical Engineering',
      });

      const res = await createQuestionBankHandler(req);
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.questionBank.title).toBe('Thermodynamics & Heat Transfer');
      expect(data.questionBank.subject).toBe('Mechanical Engineering');
      createdBankId = data.questionBank.id;
    });

    it('lists question banks with subject filter and tenant isolation', async () => {
      const reqA = makeReq(
        'GET',
        'http://localhost:3000/api/teacher/question-banks?subject=Mechanical',
        teacherTokenA
      );
      const resA = await getQuestionBanksHandler(reqA);
      const dataA = await resA.json();
      expect(dataA.questionBanks.some((b: { id: string }) => b.id === createdBankId)).toBe(true);

      // Teacher from Institution B cannot see Institution A's banks
      const reqB = makeReq(
        'GET',
        'http://localhost:3000/api/teacher/question-banks',
        teacherTokenB
      );
      const resB = await getQuestionBanksHandler(reqB);
      const dataB = await resB.json();
      expect(dataB.questionBanks.some((b: { id: string }) => b.id === createdBankId)).toBe(false);
    });

    it('retrieves question bank details', async () => {
      const req = makeReq(
        'GET',
        `http://localhost:3000/api/teacher/question-banks/${createdBankId}`,
        teacherTokenA
      );
      const res = await getQuestionBankDetailsHandler(req, {
        params: Promise.resolve({ bankId: createdBankId }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.questionBank.id).toBe(createdBankId);
    });

    it('deletes a question bank', async () => {
      // Create temporary bank to delete
      const reqCreate = makeReq('POST', 'http://localhost:3000/api/teacher/question-banks', teacherTokenA, {
        title: 'Temporary Bank To Delete',
        subject: 'General',
      });
      const resCreate = await createQuestionBankHandler(reqCreate);
      const dataCreate = await resCreate.json();

      const reqDelete = makeReq(
        'DELETE',
        `http://localhost:3000/api/teacher/question-banks/${dataCreate.questionBank.id}`,
        teacherTokenA
      );
      const resDelete = await deleteQuestionBankHandler(reqDelete, {
        params: Promise.resolve({ bankId: dataCreate.questionBank.id }),
      });
      expect(resDelete.status).toBe(200);
    });
  });

  describe('Bank Question Authoring, Taxonomy & Search', () => {
    it('adds questions with topics, difficulties, and options to bank', async () => {
      const questionPayload = {
        text: 'What is the second law of thermodynamics?',
        marks: 4,
        topic: 'Laws of Thermodynamics',
        difficulty: 'MEDIUM',
        options: [
          { label: 'A', text: 'Energy cannot be created or destroyed', isCorrect: false },
          { label: 'B', text: 'Entropy of an isolated system always increases', isCorrect: true },
          { label: 'C', text: 'Absolute zero cannot be reached', isCorrect: false },
          { label: 'D', text: 'Pressure is directly proportional to volume', isCorrect: false },
        ],
      };

      const req = makeReq(
        'POST',
        `http://localhost:3000/api/teacher/question-banks/${createdBankId}/questions`,
        teacherTokenA,
        questionPayload
      );

      const res = await addBankQuestionsHandler(req, {
        params: Promise.resolve({ bankId: createdBankId }),
      });
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.question.topic).toBe('Laws of Thermodynamics');
      expect(data.question.difficulty).toBe('MEDIUM');
      expect(data.question.options.length).toBe(4);
    });

    it('rejects questions without exactly one correct answer', async () => {
      const badPayload = {
        text: 'Invalid question without correct answer?',
        marks: 2,
        options: [
          { label: 'A', text: 'Wrong', isCorrect: false },
          { label: 'B', text: 'Also wrong', isCorrect: false },
        ],
      };

      const req = makeReq(
        'POST',
        `http://localhost:3000/api/teacher/question-banks/${createdBankId}/questions`,
        teacherTokenA,
        badPayload
      );

      const res = await addBankQuestionsHandler(req, {
        params: Promise.resolve({ bankId: createdBankId }),
      });
      expect(res.status).toBe(400);
    });

    it('searches and filters bank questions by topic and difficulty', async () => {
      const req = makeReq(
        'GET',
        `http://localhost:3000/api/teacher/question-banks/${createdBankId}/questions?difficulty=MEDIUM&topic=Thermodynamics`,
        teacherTokenA
      );

      const res = await getBankQuestionsHandler(req, {
        params: Promise.resolve({ bankId: createdBankId }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.questions.length).toBeGreaterThanOrEqual(1);
      expect(data.questions[0].difficulty).toBe('MEDIUM');
    });
  });

  describe('Question CSV Import & Export', () => {
    it('exports bank questions to CSV format', async () => {
      const req = makeReq(
        'GET',
        `http://localhost:3000/api/teacher/question-banks/${createdBankId}/export`,
        teacherTokenA
      );

      const res = await exportQuestionsHandler(req, {
        params: Promise.resolve({ bankId: createdBankId }),
      });
      expect(res.status).toBe(200);
      const csv = await res.text();
      expect(csv).toContain('text,marks,topic,difficulty,option_a,option_b,option_c,option_d,correct_option');
      expect(csv).toContain('Entropy of an isolated system always increases');
    });

    it('imports questions into bank from CSV text', async () => {
      const csvData = [
        'text,marks,topic,difficulty,option_a,option_b,option_c,option_d,correct_option',
        '"What is the SI unit of heat?","2","Calorimetry","EASY","Joule","Watt","Newton","Pascal","A"',
        '"What is isothermal expansion?","3","Processes","MEDIUM","Constant temp","Constant pressure","Constant entropy","No heat transfer","A"',
      ].join('\n');

      const req = makeReq(
        'POST',
        `http://localhost:3000/api/teacher/question-banks/${createdBankId}/questions`,
        teacherTokenA,
        csvData,
        'text/csv'
      );

      const res = await addBankQuestionsHandler(req, {
        params: Promise.resolve({ bankId: createdBankId }),
      });
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.count).toBe(2);
      expect(data.questions[0].marks).toBe(2);
    });
  });

  describe('Exam Templates', () => {
    it('creates an exam template with grading scale and cohort targets', async () => {
      const templatePayload = {
        title: 'Midterm Engineering Exam Template',
        description: 'Standard 60 min template for semester exams',
        durationMinutes: 60,
        totalMarks: 50,
        negativeMarking: 1,
        passPercentage: 40,
        targetDepartment: 'MECH',
        targetBatch: 'MECH-2026',
        gradingScale: { A: 85, B: 70, C: 55, D: 40 },
      };

      const req = makeReq('POST', 'http://localhost:3000/api/teacher/templates', teacherTokenA, templatePayload);
      const res = await createTemplateHandler(req);
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.template.title).toBe('Midterm Engineering Exam Template');
      expect(data.template.durationMinutes).toBe(60);
    });

    it('lists exam templates for the institution', async () => {
      const req = makeReq('GET', 'http://localhost:3000/api/teacher/templates', teacherTokenA);
      const res = await getTemplatesHandler(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.templates.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Exam Cloning', () => {
    it('clones an existing exam into a new draft with questions and options', async () => {
      const sourceExamId = 'a0000000-0000-0000-0000-000000000102'; // Seed Published Exam with 2 questions

      const req = makeReq(
        'POST',
        `http://localhost:3000/api/teacher/exams/${sourceExamId}/clone`,
        teacherTokenA,
        { title: 'Apex General Science Exam (Cloned Retest)' }
      );

      const res = await cloneExamHandler(req, {
        params: Promise.resolve({ examId: sourceExamId }),
      });
      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.exam.title).toBe('Apex General Science Exam (Cloned Retest)');
      expect(data.exam.questionCount).toBe(2);
      expect(data.exam.id).not.toBe(sourceExamId);
    });

    it('prevents cross-institution exam cloning', async () => {
      // Teacher B attempts to clone Teacher A's exam
      const sourceExamId = 'a0000000-0000-0000-0000-000000000102';

      const req = makeReq(
        'POST',
        `http://localhost:3000/api/teacher/exams/${sourceExamId}/clone`,
        teacherTokenB
      );

      const res = await cloneExamHandler(req, {
        params: Promise.resolve({ examId: sourceExamId }),
      });
      expect(res.status).toBe(404);
    });
  });
});
