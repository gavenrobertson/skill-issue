---
title: Behavioral and Experience Questions
summary: Day 26 - what interviewers expect from an embedded engineer with 3-4 years of experience (ownership, real debugging stories, trade-offs, working with hardware engineers), the STAR format, how to present a past project in five minutes, the stories to prepare, questions to ask them, red flags in your answers - and 14 "which answer is stronger" questions.
---

Most embedded loops include at least one conversation that is mostly about **you**: "walk me through a
project", "tell me about a hard bug", "a time you disagreed with a hardware engineer". At 3-4 years,
this round often decides the level you're offered. Candidates lose it not by having weak experience but by
describing it badly: vague, "we" for everything, no numbers, no trade-offs.

## What a mid-level embedded engineer is expected to show

- **Ownership of a feature or a subsystem end to end:** you designed it, wrote it, brought it up on
  hardware, debugged it and shipped it. Not "I fixed tickets".
- **Real debugging on real hardware:** a scope or a logic analyzer was involved; you formed hypotheses and
  narrowed them down.
- **Trade-offs:** you chose between options for reasons (RAM versus CPU, polling versus interrupts, buy
  versus build) and can say what you gave up.
- **Cross-discipline work:** you read schematics and datasheets, you worked with hardware, test and
  manufacturing engineers, and you resolved a disagreement about whether a problem was "hardware or
  software".
- **Quality habits:** code review, unit tests with mocked hardware, CI, static analysis, documentation of
  register-level decisions.
- **Growing scope:** you mentored an intern, led a small feature, improved a process. Not management, but
  beyond your own tickets.

## STAR, done properly

**S**ituation, **T**ask, **A**ction, **R**esult, in about **two minutes**:

- **Situation (15 s):** the product and the problem, concretely. "Our battery-powered gas meter was
  missing its two-year battery target by eight months."
- **Task (10 s):** what **you** owned. "I was responsible for the firmware's power budget."
- **Action (60-75 s):** the bulk. What you did, in order, with the technical detail an engineer wants:
  "I measured current with a power analyzer and found the radio's idle listening was 60% of the
  budget..." Say **I**, not **we**, for your part.
- **Result (15 s):** numbers and the lesson. "Average current dropped from 14 to 7 uA, projected life went
  to 2.4 years, and we added a current measurement to the nightly hardware test so regressions are
  caught."

Then stop and let them ask. They will dig into one detail; that's the point.

## Present a past project in five minutes

Interviewers often open with "tell me about something you've worked on". Prepare one project as a
5-minute talk:

1. **The product and its constraints** (30 s): what it does, MCU, RTOS or not, memory, power, volume.
2. **Your part** (30 s): which subsystem you owned.
3. **The architecture** (90 s): a block diagram you could draw: tasks, interrupts, data flow, buses.
4. **The hardest problem** (90 s): a bug or design challenge, how you approached it.
5. **What you'd do differently** (30 s): shows judgment and growth.

Know the numbers cold: clock speed, flash and RAM size and how much you used, sample rates, latencies,
current consumption, code size, defect counts.

## The stories to prepare

Have one concrete story for each; many questions map onto them:

| Prompt | What they're checking |
| --- | --- |
| Hardest bug you've fixed | debugging method, tools, persistence |
| A design decision and its trade-offs | technical judgment |
| Disagreement with a colleague (often a hardware engineer) | collaboration, evidence over opinion |
| A mistake or a bug you shipped | ownership, honesty, what you changed afterwards |
| A tight deadline | prioritization, communication of risk |
| Something you improved without being asked | initiative |
| Learning something new fast (a new MCU, protocol, RTOS) | ramp-up ability |

## Questions to ask them

Ask two or three; they signal what you care about:

- "What does the hardware/software split look like? How early does firmware see new boards?"
- "How do you test firmware: host unit tests, hardware-in-the-loop, CI on real boards?"
- "How are field issues reported back to the team? Do devices send crash data?"
- "What would a new engineer own in their first six months?"
- "What's the biggest technical challenge on the team right now?"
- "What does the update path look like for devices in the field?"

## Red flags in your own answers

- Everything is "we": the interviewer can't tell what you did.
- No numbers anywhere.
- Blaming hardware, another team or a previous engineer.
- A debugging story that ends in "and then it went away".
- Can't explain why something was designed the way it was ("that's how the codebase did it").
- Claiming expertise you can't back up when they dig one level deeper ("I know RTOS internals" followed by
  not being able to explain priority inheritance).
- Badmouthing a current employer.

Go deeper: [Formats and the framework](#/learn/iv-the-interview-game/formats-and-the-framework),
[Pitfalls that sink candidates](#/learn/iv-the-interview-game/pitfalls-that-sink-candidates).

## Interview answers

**"Tell me about the hardest bug you've fixed."** (A model, two minutes)
"On a BLE-connected infusion pump accessory, about one in fifty units reset during long sessions. I owned
the comms firmware, so I took it. The reset cause register said watchdog, which only told me some task
stopped checking in. I added a crash record in no-init RAM with the task that missed its check-in and
its last state, and the next field failure showed the comms task stuck waiting for an SPI transfer to the
radio. On the bench I couldn't reproduce it until I added heavy traffic on the shared SPI bus from the
flash logger: a logic analyzer showed the DMA-complete interrupt occasionally never arrived. The root
cause was a race: when the logger's transfer finished at the same moment the radio driver started its
own, the radio driver cleared the DMA flags for both channels. I fixed the driver to clear only its own
channel's flags with a write-one-to-clear, added a timeout with recovery to every DMA wait, and ran a
48-hour soak on ten units with zero resets. The lesson I took: every blocking wait in a driver needs a
timeout and an error path, and I now add that in code review."

**"Tell me about a disagreement with a hardware engineer."**
"The hardware lead thought our ADC noise was a firmware sampling problem; I thought it was the layout.
Instead of arguing, I proposed a test: I captured the raw samples with the MCU in a tight loop with
everything else off, and the noise was still there, at exactly the switching regulator's frequency, which
I showed on a spectrum from the capture. That moved the discussion to evidence. We added an RC filter and
synchronized sampling to the regulator's quiet phase as a firmware workaround for the current boards, and
the next board spin fixed the layout."

## Which answer is stronger?

:::quiz
"Tell me about a project you're proud of." Which opening is stronger?

- [ ] "We built a really cool IoT device that did a lot of things with sensors and the cloud."
- [x] "A battery-powered vibration sensor for industrial pumps: Cortex-M4, FreeRTOS, 256 KB RAM, BLE. I owned the sampling and FFT pipeline, from the ADC driver to the summary packets."
- [ ] "I've worked on many projects, so it's hard to pick one."
- [ ] "My team lead designed most of it, but I helped."

The strong opening gives the product, the constraints and your ownership in two sentences, so the
interviewer immediately knows what to dig into.
:::

:::quiz
"How did you find the bug?" Which answer is stronger?

- [ ] "I added prints everywhere until I saw what was wrong."
- [ ] "I rewrote the module and it went away."
- [x] "The reset cause was watchdog, so I logged which task last checked in. That pointed to the SPI driver, and a logic analyzer showed a missing DMA interrupt when two transfers overlapped."
- [ ] "A senior engineer looked at it and found it."

Evidence first, then a hypothesis, then the right tool to confirm it. "It went away" is a red flag: the
bug is probably still there.
:::

:::quiz
"Why did you use an RTOS on that product?" Which answer is stronger?

- [ ] "Everyone uses an RTOS nowadays."
- [ ] "The previous project used one."
- [x] "We had three independent timing domains, motor control at 10 kHz, CAN at 1 kHz and a UI, and the CAN stack needed blocking I/O; preemption isolated the control timing. The cost was about 6 KB of RAM for stacks, which we had."
- [ ] "Because bare metal is outdated."

The strong answer states the need, the benefit and the cost. Trade-offs are what the question is about.
:::

:::quiz
"Tell me about a time you made a mistake." Which answer is stronger?

- [ ] "I can't think of one; I test my code carefully."
- [x] "I shipped a flash driver that didn't handle power loss during erase; 0.1% of units lost their configuration. I wrote the fix, added a power-cut test rig to CI, and now design every flash write for power loss first."
- [ ] "The hardware team gave us a bad board, so my code failed."
- [ ] "My manager changed the requirements, so it wasn't really my mistake."

Ownership, a concrete fix and a changed habit. Claiming no mistakes or blaming others are both red flags.
:::

:::quiz
Which sentence makes your contribution clearest?

- [ ] "We redesigned the bootloader."
- [x] "I designed the A/B slot layout and the rollback logic; a colleague wrote the signature verification."
- [ ] "The team did a lot of work on the bootloader and it went well."
- [ ] "I was involved in the bootloader."

Use "I" for your part and credit others precisely. Interviewers need to know what you can do alone.
:::

:::quiz
"What would you do differently on that project?" Which answer is stronger?

- [ ] "Nothing, it went perfectly."
- [ ] "Use a different company's chips; theirs were bad."
- [x] "Set up hardware-in-the-loop tests earlier. We found timing bugs late because our host unit tests mocked the timers, so I'd add a nightly run on real boards from the first prototype."
- [ ] "Work less overtime."

A specific technical lesson with the reason shows judgment and growth.
:::

:::quiz
The interviewer asks about a technology on your resume you only used briefly (CAN). Which answer is
stronger?

- [ ] Describe it as if you were an expert and hope they don't dig
- [x] "I used it for one project: I wrote the message handlers on top of the vendor's driver and debugged bus-off issues with a CAN analyzer. I haven't written a CAN driver from scratch, but I know the frame format, arbitration and error states."
- [ ] "I don't really know CAN."
- [ ] Change the subject to something you know better

Precise scope plus what you do know. Overclaiming collapses at the first follow-up question; underclaiming
wastes real experience.
:::

:::quiz
"Tell me about working with hardware engineers." Which answer is stronger?

- [ ] "Hardware engineers usually blame firmware, so I make sure to prove it's their fault."
- [x] "I review schematics for the parts I'll drive, join board bring-up, and when a problem could be either side, I propose a test that separates them; for example, measuring the signal on a scope at the pin before changing code."
- [ ] "I don't interact with them much; I get a pinout and write the code."
- [ ] "They give me requirements and I implement them."

Collaboration and evidence-based debugging across the boundary are exactly what embedded teams need.
:::

:::quiz
Which result statement is stronger?

- [ ] "It made the system a lot better."
- [ ] "Customers were happy."
- [x] "Boot time went from 2.1 s to 380 ms, which let the device meet the 500 ms requirement for the automotive customer."
- [ ] "It was faster."

Numbers and the business reason. Measure before and after so that you have them.
:::

:::quiz
Which question to ask the interviewer at the end is strongest?

- [ ] "How much vacation do I get?"
- [ ] "What does your company do?"
- [x] "How do field failures get back to the firmware team? Do devices report crash data?"
- [ ] "Did I pass?"

It shows you care about production quality and gives you real information about the engineering
culture. Research what the company does before the interview; leave compensation for the recruiter.
:::

:::quiz
A behavioral answer has run for four minutes and you haven't reached the result. What should you do?

- [ ] Keep going; more detail is always better
- [x] Wrap up with the result in one or two sentences and offer to go deeper into any part
- [ ] Apologize and start over
- [ ] Ask the interviewer whether they're bored

Two minutes is the target. Interviewers want to choose the detail to dig into; a long monologue uses up
the time they need for other questions.
:::

:::quiz
"Why are you leaving your current job?" Which answer is stronger?

- [ ] "My manager is terrible and the codebase is a mess."
- [x] "I've learned a lot on consumer devices; I want to work on safety-critical motor control, and this team does exactly that."
- [ ] "For the money."
- [ ] "I'm bored."

Positive and specific about what you're moving toward. Complaining about the current employer is a red
flag even when it's true.
:::

:::quiz
The interviewer asks you to explain something from your project, and you realize midway that you don't
remember the details. What's best?

- [ ] Make up plausible details
- [x] Say what you do remember, be clear about what you don't, and explain how you'd find out
- [ ] Say "it was confidential"
- [ ] Switch to a different project without saying why

Interviewers probe until they reach the edge of your knowledge on purpose. Honesty at that edge is graded
well; invented details unravel with the next question.
:::

:::quiz
What does "ownership" mean to an interviewer evaluating a 3-4 year embedded engineer?

- [ ] Working long hours
- [ ] Never asking for help
- [x] Taking a feature or problem from start to finish, including the unglamorous parts (bring-up, testing, field issues), and following up after it ships
- [ ] Owning the most lines of code in the repository

Mid-level engineers are expected to drive work to completion and handle the loose ends without being
asked: that's the step up from junior.
:::
