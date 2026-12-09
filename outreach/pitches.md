# Pitches (drafts, not sent)

Written 9 Dec 2026. Both need Pravar's approval before anything goes out.

---

## 1. ChessBase India

Send after the IIT arena has a confirmed date, so the email carries a real event.
Fill in the two bracketed parts. I do not have a contact address for them; use
the one on their site or a personal intro if you have one.

**Subject:** An IIT Delhi grad's chess variant, and its first inter-IIT tournament on [date]

Hi Sagar,

I'm Pravar, IIT Delhi CS 2025. I built a chess variant called Hollow Chess and
I'm running its first tournament for IIT chess clubs on [date]. I think it would
make a short, fun piece for ChessBase India.

The whole rule change is one sentence: every third turn, instead of moving a
piece, you may pick up an empty square of the board and put it down somewhere
else. The square you took leaves a hole. Rooks, bishops and queens can't cross
a hole, kings can't step into one, knights jump over. Everything else is chess,
and you still win by checkmate.

What comes out of it:

- Kings stranded on islands that only a knight can reach.
- Mates in one where no piece moves at all: you lift one square and it is mate.
- A "checkmate" that isn't, because the defender removes the square the check
  travels along.

It is free in the browser at https://hollowchess.com, no download and no login
needed to play. There are 153 solver-checked puzzles, a daily puzzle that is the
same for everyone, bots, and a one-hour arena every Sunday at 8pm IST.

The tournament: [N] players from [clubs], one hour, most points wins, with a
small prize for the winner and a draw among everyone who finishes three games.

If it's of interest I'd be glad to send positions, a few puzzles for your
readers to solve, or to set up a game for anyone on your team who wants to try
it on stream.

Thanks,
Pravar Kataria
https://hollowchess.com

---

## 2. Show HN

Post on a weekday, roughly 6:30–8:30pm IST (US morning). Be at the keyboard for
the next two or three hours to answer comments; that matters more than the post.
The link goes in the URL field, the text below in the text field.

**Title:** Show HN: Hollow Chess – chess where you can move the squares of the board

**URL:** https://hollowchess.com

**Text:**

Hollow Chess is chess with one extra rule: every third turn, instead of moving a
piece, you can pick up an empty square of the board and put it down anywhere
that touches the rest of the board. The place it came from becomes a hole.
Sliding pieces can't cross a hole, kings can't step into one, knights jump over.
You still win by checkmate.

I wanted a variant that keeps checkmate but changes what a plan looks like, and
moving one square turned out to be enough. You can cut a bishop's diagonal, open
a file for a rook, or strand a king on an island.

Some things that were interesting to build:

- The board is a set of cells, not an 8x8 array, so it can grow past its
  original outline and split into islands.
- A "check" is not always check for long: on a board turn the defender can
  remove the square between the attacker and the king. Mate has to survive that.
- Puzzles are proved offline by a full-width solver: at every one of the
  solver's moves exactly one action forces mate, so the browser can grade you
  without running an engine.
- It is plain HTML, CSS and JavaScript with no build step, hosted on GitHub
  Pages, with Supabase for accounts and ratings.

You can play a bot or solve today's puzzle without an account. The puzzle is
the fastest way to see the idea: https://hollowchess.com/daily

Two things I'd like opinions on: in engine self-play Black scores a little
better (Black gets the first board turn), and strong players tell me the opening
turns into taking squares away from each other's pieces. I'd like to fix both
with one small rule rather than several.
