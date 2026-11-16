# Presenting /twilio (10 minutes)

> Superseded (2026-11-15): this tour describes pages removed in the visitor revamp. Use docs/prep/PRESENTATION-GUIDE.md instead.

Flow: Operations, Architecture whiteboard, morph into a conversation, Conversations, Brief. Say once that the figures are illustrative and the runs are recorded.

## 0:00 Operations - /twilio
- The badge reads Recorded unless the backend is running, then Live. Say: "Numbers for today, and the architecture lights up with each event."
- Point at the activity feed. Click one line to open that conversation.
- Switch to 7 days, then 30 days. Say: "Illustrative pilot data. Pilot clinics against control."

## 2:00 Architecture - nav: Architecture
- Space or the right arrow advances the sketch; the left arrow goes back.
- Step 1: patients text and call. Step 2: Twilio carries the audio and texts. Step 3: Lakeshore keeps the logic. Step 4: dashed boxes are production design. 18% to 12% no-shows is about $3.15M a year.
- Flow tabs: Text, Voice, Waitlist. Pick Text, then press once more. The boxes sharpen into the live diagram and the first replay plays.

## 4:00 Conversations - nav: Conversations
- Text: reminder, reply R, the visit moves. Consent is checked before the text goes out.
- Waitlist: first YES wins at the database, the second is told it is filled. Use the patient tabs.
- Voice: text, then a call that already holds the thread. Open the transcript tab. Urgent symptoms go to a person.
- Arrow keys step hop by hop. Presenter opens the notes in a second window.

## 8:30 Brief - nav: Brief
- Four numbers, three questions, four gated steps, $3.15M a year. Compliance chips: BAA, minimum necessary, consent first, 10DLC, audit.

## Close
"Twilio carries the conversation, Lakeshore keeps the logic. The first gate is a signed BAA and an approved 10DLC campaign."

## If asked
- Is this live? Recorded runs by default. With the backend running, the badge turns Live and real events appear. The web app never sends texts or places calls.
