/** Everything on this page that is particular to Tasks. */
export const PRODUCT: {
  name: string;
  repo: string;
  devAppUrl: string;
  headline: string;
  lead: string;
  underButtons: string;
  /** Describes the looping hero video for screen readers. */
  heroLabel: string;
  /** chapters: where each part of the recorded tour starts, in seconds. */
  tour: { title: string; text: string; chapters: { t: number; title: string }[] };
  features: { title: string; items: { title: string; text: string; shot: string; alt: string }[] };
  steps: string[];
  example: string;
  closing: string;
  faq: string[][];
} = {
  "name": "Tasks",
  "repo": "https://github.com/sahil0x01/prefill-tasks",
  "devAppUrl": "http://localhost:5183",
  "headline": "Tasks the server can't read.",
  "lead": "Lists, dates and reminders, encrypted in your browser before they're saved. Open source, and free to self-host.",
  "underButtons": "Free up to 100 MB. Uses your prefill account, so Notes and Journal open with it too.",
  "heroLabel": "prefill Tasks in use: clearing today, adding a task typed as a sentence, attaching files, planning on the calendar, moving a card on a board, approving an AI agent, and the tasks as the server sees them",
  "tour": {
    "title": "A week in Tasks.",
    "text": "Adding tasks, planning on the calendar, moving cards on a board, and clearing today.",
    "chapters": [
      { "t": 0, "title": "Today, at a glance" },
      { "t": 6.5, "title": "Type it as a sentence" },
      { "t": 15.8, "title": "Subtasks, notes and files" },
      { "t": 37.2, "title": "Plan on the calendar" },
      { "t": 50.3, "title": "Boards with sections" },
      { "t": 58.8, "title": "Search everything" },
      { "t": 63, "title": "Clear today" },
      { "t": 74.9, "title": "Your agent, your rules" },
      { "t": 91.3, "title": "What the server stores" },
      { "t": 97, "title": "Keys live only in memory" }
    ]
  },
  "features": {
    "title": "Lists, boards and a calendar.",
    "items": [
      {
        "title": "Today and what's next",
        "text": "Due dates and times, repeats, priorities, subtasks and #tags, all from the keyboard.",
        "shot": "/demo/shot-upcoming.jpg",
        "alt": "Upcoming: a two-week strip showing how busy each day is, then tomorrow's and Monday's tasks with times and lists"
      },
      {
        "title": "Boards and calendar",
        "text": "Show a list as a board with sections, or see the month with your time estimates added up.",
        "shot": "/demo/shot-board.jpg",
        "alt": "The Work list as a board with To do, Doing and Waiting columns, each adding up its time estimates"
      },
      {
        "title": "Your agent, your rules",
        "text": "An AI agent on your computer can use the lists you pick, through MCP. You can revoke it at any time.",
        "shot": "/demo/shot-agent.jpg",
        "alt": "Agent access: Claude approved to read the Inbox and Work lists and add tasks, with what it did listed under Activity"
      }
    ]
  },
  "steps": [
    "Your password makes the key, in your browser.",
    "Tasks, lists and files are encrypted before they're uploaded.",
    "The server gets the encrypted copy, and the time of any reminder you set."
  ],
  "example": "Renew passport before Friday. High priority, with the two forms attached.",
  "closing": "Start planning in private",
  "faq": [
    [
      "Can you read my tasks?",
      "No. Your prefill password makes the key in your browser, and it is never sent to us. To send a reminder, the server is told its time, and nothing about the task."
    ],
    [
      "Do I need a separate account for each app?",
      "No. One prefill account works in Notes, Journal and Tasks."
    ],
    [
      "What if I forget my password?",
      "Use the recovery key you get at signup. Lose both and your tasks can't be decrypted."
    ],
    [
      "Can I share a list?",
      "Not yet."
    ],
    [
      "What does it cost?",
      "Hosted prefill is free for up to 100 MB, with every feature included. The paid prefill plan gives 100 GB for $5 a month or $50 a year. One plan covers every prefill app, and you manage it from the account page in any of them."
    ]
  ]
};
