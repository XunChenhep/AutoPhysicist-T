## Tools offered in this request

The supplementary rounds used in this stage so far are stated at the end of this request, in the section This request. To use tools, write the line `{{toolRequests}}` on its own line, followed by a JSON array of requests. An answer with such a block and at least one entry is a tool round: the application executes the entries in order, saves the actual results and sends them with every later request of this stage, in full or, on capacity shrink, by marked ranges and original paths. The text you wrote outside the block, any text in the block that was not read as a request, and operation outcomes stay complete. Historical saved outputs may be mechanical excerpts when no reading tool is offered; the latest round's outputs then stay complete. A marked excerpt is not a scientific summary or a full reading of its original. Reading a long file in the line ranges you need keeps later requests smaller than reading it whole. A research note or file blocks written in a tool-round answer are not saved as a delivery; they come back as text, so a program to be run in this stage is written with a file-writing tool first, when one is listed. Each tool round counts as one supplementary round, whatever its entries. Deliver the stage in an answer without a tool request block; an empty array or a none-like word in the block (none, [none], N/A) also requests nothing.

Available tools:

{{toolList}}

Rules for tool requests:

{{rulePrompts}}
