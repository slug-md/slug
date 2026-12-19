---
title: A reading list for a 25-minute train ride
published: 2026-11-14T08:00:00-08:00
modified: 2026-11-16T09:15:00-08:00
tags: [Tools, TypeScript, Reading]
---
# A reading list for a 25-minute train ride

My train takes 25 minutes. I used to open the longest article first and close it halfway through. Now I set aside five minutes for finding a seat and packing up, and pick two short pieces before I leave.

## The budget

The [sample queue](../assets/reading-list.csv) has three pieces. The first two fit the available $25 - 5 = 20$ minutes exactly.

| Article | Minutes | Take it? |
| --- | ---: | --- |
| A field guide to footnotes | 8 | Yes |
| The shape of a permalink | 12 | Yes |
| A tour of the night sky | 18 | Next trip |

## Keep the original order

I scan from the top and skip anything too long for the remaining time. This keeps older entries near the front.

```ts
function pack(minutes: number[], budget: number) {
  return minutes.filter(duration => {
    if (duration > budget) return false
    budget -= duration
    return true
  })
}

pack([8, 12, 18], 20) // [8, 12]
```

### What happens to the long articles?

```mermaid
flowchart LR
  A[Next article] --> B{Fits the ride?}
  B -->|Yes| C[Save offline]
  B -->|No| D[Keep for Saturday]
```

> [!NOTE]
> On Saturday I start with the longest piece left in the queue. Otherwise the short ones always win.

I wrote down [one change after a week of commuting](../notes/reading-list.md). The [project page](../projects.md) has the latest sample.
