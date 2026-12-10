# Delete sent Q&A

![Every answer has a delete button below it](preview.svg)

Every completed answer has a "Delete this Q&A" button. Clicking it asks for confirmation, then:

1. the Client sends that Turn's number to the Host `/deluser` command;
2. the Host appends one **empty** `system/message` surface replacement covering every
   model-visible surface node of that Turn (question, answer, tool results) up to
   the next Turn;
3. an empty message derives no LLM message, so the Turn disappears from model
   history while the system prompt and every other Turn stay intact;
4. the Client records that Turn in browser storage and hides its transcript rows
   and Turn navigation dot with a stylesheet of its own.

Every original event stays in the append-only log. Deleting is refused while an
answer is running.
