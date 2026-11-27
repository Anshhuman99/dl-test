import type { ExamDetail, ExamInput, QuestionInput } from './exam-types';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateExamInput(input: Partial<ExamInput>): ValidationResult {
  const errors: string[] = [];

  if (!input.title || typeof input.title !== 'string' || input.title.trim().length === 0) {
    errors.push('Exam title is required.');
  } else if (input.title.trim().length > 255) {
    errors.push('Exam title cannot exceed 255 characters.');
  }

  if (typeof input.instructions === 'string' && input.instructions.length > 10000) {
    errors.push('Instructions cannot exceed 10,000 characters.');
  }

  if (
    input.durationMinutes === undefined ||
    input.durationMinutes === null ||
    !Number.isInteger(input.durationMinutes) ||
    input.durationMinutes < 1 ||
    input.durationMinutes > 1440
  ) {
    errors.push('Duration must be an integer between 1 and 1,440 minutes (24 hours).');
  }

  if (
    input.totalMarks === undefined ||
    input.totalMarks === null ||
    typeof input.totalMarks !== 'number' ||
    Number.isNaN(input.totalMarks) ||
    input.totalMarks <= 0 ||
    input.totalMarks > 100000
  ) {
    errors.push('Total marks must be a positive number up to 100,000.');
  }

  if (
    input.negativeMarking === undefined ||
    input.negativeMarking === null ||
    typeof input.negativeMarking !== 'number' ||
    Number.isNaN(input.negativeMarking) ||
    input.negativeMarking < 0 ||
    input.negativeMarking > 100000
  ) {
    errors.push('Negative marking must be a non-negative number up to 100,000.');
  }

  const hasStart = Boolean(input.startsAt);
  const hasEnd = Boolean(input.endsAt);

  if (hasStart !== hasEnd) {
    errors.push('Both scheduled start and end times must be provided together, or both left blank.');
  } else if (hasStart && hasEnd && input.startsAt && input.endsAt) {
    const start = new Date(input.startsAt);
    const end = new Date(input.endsAt);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      errors.push('Scheduled start and end times must be valid ISO date strings.');
    } else {
      if (end.getTime() <= start.getTime()) {
        errors.push('Scheduled end time must be after scheduled start time.');
      }
      const durationMs = (input.durationMinutes || 0) * 60 * 1000;
      if (end.getTime() - start.getTime() < durationMs) {
        errors.push('Scheduled examination window must be at least as long as exam duration.');
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function validateQuestionInput(input: Partial<QuestionInput>): ValidationResult {
  const errors: string[] = [];

  if (!input.text || typeof input.text !== 'string' || input.text.trim().length === 0) {
    errors.push('Question text is required.');
  } else if (input.text.trim().length > 10000) {
    errors.push('Question text cannot exceed 10,000 characters.');
  }

  if (
    input.marks === undefined ||
    input.marks === null ||
    typeof input.marks !== 'number' ||
    Number.isNaN(input.marks) ||
    input.marks <= 0 ||
    input.marks > 100000
  ) {
    errors.push('Question marks must be a positive number up to 100,000.');
  }

  if (input.difficulty && !['EASY', 'MEDIUM', 'HARD'].includes(input.difficulty)) {
    errors.push('Difficulty must be EASY, MEDIUM, or HARD.');
  }

  if (!input.options || !Array.isArray(input.options)) {
    errors.push('Question must have options.');
    return { valid: false, errors };
  }

  if (input.options.length !== 4) {
    errors.push('Question must have exactly 4 multiple-choice options (A, B, C, D).');
  }

  const expectedLabels = ['A', 'B', 'C', 'D'];
  const seenLabels = new Set<string>();
  let correctCount = 0;

  for (const opt of input.options) {
    if (!expectedLabels.includes(opt.label)) {
      errors.push(`Invalid option label "${opt.label}". Expected A, B, C, or D.`);
    }
    seenLabels.add(opt.label);

    if (!opt.text || typeof opt.text !== 'string' || opt.text.trim().length === 0) {
      errors.push(`Option ${opt.label} text cannot be empty.`);
    } else if (opt.text.trim().length > 2000) {
      errors.push(`Option ${opt.label} text cannot exceed 2,000 characters.`);
    }

    if (opt.isCorrect) {
      correctCount += 1;
    }
  }

  if (seenLabels.size !== 4) {
    errors.push('Options must contain one entry for each of labels A, B, C, and D.');
  }

  if (correctCount !== 1) {
    errors.push(`Exactly one option must be marked correct. Found: ${correctCount}.`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function validatePublish(exam: ExamDetail): { canPublish: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (exam.status === 'PUBLISHED') {
    reasons.push('Exam is already published.');
    return { canPublish: false, reasons };
  }

  if (!exam.instructions || exam.instructions.trim().length === 0) {
    reasons.push('Exam instructions must be provided before publishing.');
  }

  if (!exam.startsAt || !exam.endsAt) {
    reasons.push('Exam must have scheduled start and end times before publishing.');
  } else {
    const start = new Date(exam.startsAt).getTime();
    const end = new Date(exam.endsAt).getTime();
    const durationMs = exam.durationMinutes * 60 * 1000;
    if (end - start < durationMs) {
      reasons.push('Scheduled examination window must be at least as long as exam duration.');
    }
  }

  if (exam.adaptiveSettings) return { canPublish: reasons.length === 0, reasons };

  if (!exam.questions || exam.questions.length === 0) {
    reasons.push('Exam must contain at least one question before publishing.');
  } else {
    let sumMarks = 0;
    let minMarks = Infinity;

    for (const q of exam.questions) {
      sumMarks += Number(q.marks);
      if (Number(q.marks) < minMarks) minMarks = Number(q.marks);

      const qValidation = validateQuestionInput({
        text: q.text,
        marks: Number(q.marks),
        options: q.options.map((o) => ({
          label: o.label,
          text: o.text,
          isCorrect: Boolean(o.isCorrect),
        })),
      });

      if (!qValidation.valid) {
        reasons.push(`Question #${q.position} is invalid: ${qValidation.errors.join(', ')}`);
      }
    }

    // Floating point tolerance check
    if (Math.abs(sumMarks - exam.totalMarks) > 0.001) {
      reasons.push(
        `Sum of question marks (${sumMarks}) does not match configured exam total marks (${exam.totalMarks}).`
      );
    }

    if (exam.negativeMarking > 0 && exam.negativeMarking > minMarks) {
      reasons.push(
        `Negative marking (${exam.negativeMarking}) cannot exceed the marks of the lowest-value question (${minMarks}).`
      );
    }
  }

  return {
    canPublish: reasons.length === 0,
    reasons,
  };
}
