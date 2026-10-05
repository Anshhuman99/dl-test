                    ┌─────────────────┐
                    │  Candidate PC   │
                    │                 │
                    │ Exam + Webcam   │
                    └────────┬────────┘
                             │
                    camera / exam data
                             │
              ┌──────────────┴──────────────┐
              │                             │
              ▼                             ▼
       ┌──────────────┐             ┌──────────────┐
       │ Main Backend │             │ face-service │
       │              │             │              │
       │ Exam         │             │ Detection    │
       │ Attempts     │             │ Embedding    │
       │ Answers      │             │ Verification │
       │ Events       │             │ Liveness     │
       └──────┬───────┘             └──────┬───────┘
              │                            │
              └────────────┬───────────────┘
                           ▼
                  ┌─────────────────┐
                  │ ProctoringEvent │
                  │     Engine      │
                  └────────┬────────┘
                           │
                    ┌──────┴──────┐
                    ▼             ▼
                 Database      WebSocket
                                  │
                                  ▼
                         Teacher Dashboard
                         