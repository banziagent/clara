import { describe, expect, it } from 'vitest';
import {
  addCriteria,
  CRITERIA_TITLE,
  getSection,
  HANDOFF_TITLE,
  parseCriteria,
  preamble,
  sectionRange,
  sections,
  setCriteria,
  setSection,
  underTitle,
} from '../../../library/format/body.js';

const BODY = [
  'People sign in with an email and a one-time code. No passwords.',
  '',
  '## Acceptance criteria',
  '',
  '- [x] Requesting a code sends one email, limited to 5 per hour',
  '- [ ] A correct code creates a session that lasts 30 days',
  '- [ ] A wrong or expired code shows a clear error',
  '',
  '## Handoff',
  '',
  'The code-request endpoint is done and tested.',
].join('\n');

const FENCED = [
  'How to reproduce:',
  '',
  '```md',
  '## Acceptance criteria',
  '- [x] this is an example, not a criterion',
  '```',
  '',
  '## Acceptance criteria',
  '',
  '- [ ] Real one',
  '',
  '~~~~',
  '- [x] also an example',
  '```',
  '## Handoff',
  '~~~~',
  '',
  '- [x] Real two',
].join('\n');

describe('reading the parts of a body', () => {
  it('finds the description and the sections', () => {
    expect(preamble(BODY)).toBe('People sign in with an email and a one-time code. No passwords.');
    expect(sections(BODY)).toEqual([
      {
        title: 'Acceptance criteria',
        level: 2,
        content: [
          '- [x] Requesting a code sends one email, limited to 5 per hour',
          '- [ ] A correct code creates a session that lasts 30 days',
          '- [ ] A wrong or expired code shows a clear error',
        ].join('\n'),
      },
      { title: 'Handoff', level: 2, content: 'The code-request endpoint is done and tested.' },
    ]);
  });

  it('handles a body with no headings, and an empty one', () => {
    expect(preamble('Only a description.')).toBe('Only a description.');
    expect(sections('Only a description.')).toEqual([]);
    expect(preamble('')).toBe('');
    expect(sections('')).toEqual([]);
    expect(preamble('## Handoff\n\nText.')).toBe('');
  });

  it('finds a section whatever the case, spacing or trailing colon of its heading', () => {
    expect(getSection('### handoff:\n\nText.', HANDOFF_TITLE)).toBe('Text.');
    expect(getSection('#  Acceptance   Criteria  ##\n\n- [ ] One', CRITERIA_TITLE)).toBe(
      '- [ ] One',
    );
    expect(getSection(BODY, 'Notes')).toBeUndefined();
  });

  it('keeps sub-sections inside their section', () => {
    const body = '## Handoff\n\nDone so far.\n\n### Next\n\nSessions.\n\n## Notes\n\nOther.';
    expect(getSection(body, 'Handoff')).toBe('Done so far.\n\n### Next\n\nSessions.');
    expect(getSection(body, 'Next')).toBe('Sessions.');
  });

  it('does not take a heading inside a code block for structure', () => {
    expect(sections(FENCED).map((section) => section.title)).toEqual(['Acceptance criteria']);
    expect(preamble(FENCED)).toContain('this is an example');
  });

  it('treats a fence that never closes as code to the end', () => {
    expect(sections('Intro\n\n```\n## Not a heading')).toEqual([]);
  });
});

describe('underTitle', () => {
  it('drops the heading a page opens with when it is the title shown', () => {
    expect(
      underTitle('# Sign-in by email\n\nA link, good for fifteen minutes.', 'Sign-in by email'),
    ).toBe('A link, good for fifteen minutes.');
    expect(underTitle('\n\n# Retro: Checkout ##\r\n\r\nShip smaller.', 'Retro: Checkout')).toBe(
      'Ship smaller.',
    );
    expect(underTitle('# Conventions', 'Conventions')).toBe('');
  });

  it('keeps the text as written when it does not open with that heading', () => {
    // A proposed note's title is its own; its text starts at once.
    expect(underTitle('Only the hash is kept.', 'Tokens are hashed')).toBe(
      'Only the hash is kept.',
    );
    // A heading further down, a smaller heading, or another title stays.
    expect(underTitle('Intro\n\n# Spec', 'Spec')).toBe('Intro\n\n# Spec');
    expect(underTitle('## Spec\n\nText', 'Spec')).toBe('## Spec\n\nText');
    expect(underTitle('# Spec v2\n\nText', 'Spec')).toBe('# Spec v2\n\nText');
  });
});

describe('sectionRange', () => {
  it('spans a section from its heading to the next heading of its level', () => {
    const body = 'Intro\n\n## Handoff\n\nDone A.\n\n### Detail\n\nMore.\n\n## Notes\n\nLast.';
    const range = sectionRange(body, HANDOFF_TITLE);
    expect(range).toBeDefined();
    const { start, end } = range as { start: number; end: number };
    expect(body.slice(start, end)).toBe('## Handoff\n\nDone A.\n\n### Detail\n\nMore.\n\n');
    expect(body.slice(0, start) + body.slice(end)).toBe('Intro\n\n## Notes\n\nLast.');
  });

  it('runs to the end of the body for the last section, and finds nothing that is not there', () => {
    const body = 'Intro\n\n## Handoff\nAll done.';
    expect(sectionRange(body, 'handoff')).toEqual({ start: 7, end: body.length });
    expect(sectionRange(body, 'Missing')).toBeUndefined();
    expect(sectionRange('```\n## Handoff\n```', HANDOFF_TITLE)).toBeUndefined();
  });
});

describe('setSection', () => {
  it('replaces the text under a heading and leaves the rest alone', () => {
    const next = setSection(BODY, HANDOFF_TITLE, 'Sessions are done.\n\nNext: the error page.\n');
    expect(getSection(next, HANDOFF_TITLE)).toBe('Sessions are done.\n\nNext: the error page.');
    expect(preamble(next)).toBe(preamble(BODY));
    expect(parseCriteria(next)).toEqual(parseCriteria(BODY));
    expect(next.endsWith('Next: the error page.')).toBe(true);
  });

  it('keeps the heading as the person wrote it', () => {
    expect(setSection('### handoff:\n\nOld.', HANDOFF_TITLE, 'New.')).toBe('### handoff:\n\nNew.');
  });

  it('adds a section at the end when the body has none', () => {
    expect(setSection('Description.', HANDOFF_TITLE, 'First note.')).toBe(
      'Description.\n\n## Handoff\n\nFirst note.',
    );
    expect(setSection('', HANDOFF_TITLE, 'First note.')).toBe('## Handoff\n\nFirst note.');
  });

  it('adds a section above another when asked', () => {
    const body = 'Description.\n\n## Handoff\n\nNote.';
    expect(setSection(body, 'Plan', 'Steps.', { before: HANDOFF_TITLE })).toBe(
      'Description.\n\n## Plan\n\nSteps.\n\n## Handoff\n\nNote.',
    );
    expect(setSection('Description.', 'Plan', 'Steps.', { before: HANDOFF_TITLE })).toBe(
      'Description.\n\n## Plan\n\nSteps.',
    );
  });

  it('removes a section when given nothing to put in it', () => {
    expect(setSection(BODY, HANDOFF_TITLE, '')).toBe(BODY.slice(0, BODY.indexOf('\n\n## Handoff')));
    expect(setSection('## Handoff\n\nOnly this.', HANDOFF_TITLE, '  \n')).toBe('');
    expect(setSection('Description.\n\n', 'Plan', '')).toBe('Description.');
  });

  it('replaces a section in the middle without touching its neighbours', () => {
    const body = '## One\n\nA.\n\n## Two\n\nB.\n\n## Three\n\nC.';
    expect(setSection(body, 'Two', 'B2.')).toBe('## One\n\nA.\n\n## Two\n\nB2.\n\n## Three\n\nC.');
  });

  it('closes a code block the new text left open, so the next section stays a section', () => {
    const body = '## Handoff\n\nOld.\n\n## Notes\n\nKeep.';
    const next = setSection(body, HANDOFF_TITLE, '~~~~\nnpm test');
    expect(next).toBe('## Handoff\n\n~~~~\nnpm test\n~~~~\n\n## Notes\n\nKeep.');
    expect(getSection(next, 'Notes')).toBe('Keep.');
  });

  it('closes a code block the body left open before adding a section after it', () => {
    const fence = '`'.repeat(3);
    const next = setSection(
      `Intro.\n\n${fence}\nconst a = 1;`,
      HANDOFF_TITLE,
      'Next: the session.',
    );
    expect(next).toBe(
      `Intro.\n\n${fence}\nconst a = 1;\n${fence}\n\n## Handoff\n\nNext: the session.`,
    );
    expect(getSection(next, HANDOFF_TITLE)).toBe('Next: the session.');
  });
});

describe('acceptance criteria', () => {
  it('reads the checklist in order', () => {
    expect(parseCriteria(BODY)).toEqual([
      { text: 'Requesting a code sends one email, limited to 5 per hour', done: true },
      { text: 'A correct code creates a session that lasts 30 days', done: false },
      { text: 'A wrong or expired code shows a clear error', done: false },
    ]);
  });

  it('reads every checklist style, nested items and other headings for the section', () => {
    const body =
      '## Acceptance\n\n* [X] Star\n+ [ ] Plus\n  - [x] Nested\n- plain bullet\n- [] not a box';
    expect(parseCriteria(body)).toEqual([
      { text: 'Star', done: true },
      { text: 'Plus', done: false },
      { text: 'Nested', done: true },
    ]);
    expect(parseCriteria('# Criteria:\n- [ ] One')).toEqual([{ text: 'One', done: false }]);
  });

  it('finds none when there is no section, and ignores checklists elsewhere', () => {
    expect(parseCriteria('- [ ] A to-do in the description')).toEqual([]);
    expect(parseCriteria('## Notes\n\n- [x] Not a criterion')).toEqual([]);
    expect(parseCriteria('')).toEqual([]);
  });

  it('ignores checklists inside code blocks', () => {
    expect(parseCriteria(FENCED)).toEqual([
      { text: 'Real one', done: false },
      { text: 'Real two', done: true },
    ]);
  });

  it('ticks and unticks by position, changing only the box', () => {
    const next = setCriteria(
      BODY,
      new Map([
        [0, false],
        [2, true],
      ]),
    );
    expect(next).toBe(
      BODY.replace('- [x] Requesting', '- [ ] Requesting').replace(
        '- [ ] A wrong',
        '- [x] A wrong',
      ),
    );
  });

  it('keeps the bullet style, the indent and the text of the item it ticks', () => {
    const body = '## Acceptance criteria\n\n  * [ ]  Keeps   its spacing\n';
    expect(setCriteria(body, new Map([[0, true]]))).toBe(
      '## Acceptance criteria\n\n  * [x]  Keeps   its spacing\n',
    );
  });

  it('ticks the real item, not the example in a code block', () => {
    const next = setCriteria(FENCED, new Map([[0, true]])) as string;
    expect(next).toContain('- [x] Real one');
    expect(next).toContain('- [x] this is an example, not a criterion');
    expect(parseCriteria(next).map((item) => item.done)).toEqual([true, true]);
  });

  it('says so when a position does not exist', () => {
    expect(setCriteria(BODY, new Map([[3, true]]))).toBeUndefined();
    expect(setCriteria('No criteria here.', new Map([[0, true]]))).toBeUndefined();
    expect(setCriteria(BODY, new Map())).toBe(BODY);
  });

  it('adds criteria after the last one', () => {
    const next = addCriteria(BODY, ['Codes expire after 10 minutes', 'Works on mobile']);
    expect(parseCriteria(next).map((item) => item.text)).toEqual([
      'Requesting a code sends one email, limited to 5 per hour',
      'A correct code creates a session that lasts 30 days',
      'A wrong or expired code shows a clear error',
      'Codes expire after 10 minutes',
      'Works on mobile',
    ]);
    expect(getSection(next, HANDOFF_TITLE)).toBe('The code-request endpoint is done and tested.');
    expect(addCriteria(BODY, [])).toBe(BODY);
  });

  it('creates the section above the handoff when the body has none', () => {
    expect(addCriteria('Description.\n\n## Handoff\n\nNote.', ['First'])).toBe(
      'Description.\n\n## Acceptance criteria\n\n- [ ] First\n\n## Handoff\n\nNote.',
    );
    expect(addCriteria('', ['First', 'Second'])).toBe(
      '## Acceptance criteria\n\n- [ ] First\n- [ ] Second',
    );
  });

  it('fills a section that has a heading and no checklist yet', () => {
    expect(
      addCriteria('## Acceptance\n\nTo be agreed with design.\n\n## Handoff\n\nNote.', ['First']),
    ).toBe('## Acceptance\n\nTo be agreed with design.\n\n- [ ] First\n\n## Handoff\n\nNote.');
    expect(addCriteria('## Criteria', ['First'])).toBe('## Criteria\n\n- [ ] First');
  });

  it('writes each new criterion on one line, whatever whitespace it was given', () => {
    const next = addCriteria('## Acceptance criteria\n\n- [ ] One', ['Two\nlines  and\tspaces ']);
    expect(next).toBe('## Acceptance criteria\n\n- [ ] One\n- [ ] Two lines and spaces');
    expect(parseCriteria(next).map((item) => item.text)).toEqual(['One', 'Two lines and spaces']);
  });

  it('closes a code block the body left open before adding the section', () => {
    const fence = '`'.repeat(3);
    const next = addCriteria(`Text\n\n${fence}\nopen`, ['First']);
    expect(next).toBe(`Text\n\n${fence}\nopen\n${fence}\n\n## Acceptance criteria\n\n- [ ] First`);
    expect(parseCriteria(next)).toEqual([{ text: 'First', done: false }]);
  });
});
