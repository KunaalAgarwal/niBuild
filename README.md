# niBuild

Recent advances in neuroimaging have led to an unprecedented emphasis on imaging in brain research. Despite progress in standardizing data dissemination, analysis remains fragmented.

The absence of analysis workflow standards leads to irreproducible and potentially invalid results, opacity in the literature, and reinforces archaic, esoteric analysis practices.

niBuild aims to solve the above as a web-based graphical user interface (GUI) enabling visual construction of multi-modal preprocessing and analysis workflows.
The open-source architecture follows the FAIR principles for optimization of data sharing. niBuild workflows are portable, environment-agnostic containers. Individual operations are implemented via the Common Workflow Language (CWL) as standalone tools.

For theoretical information please see the **paper (in progress)** or **[poster](https://github.com/KunaalAgarwal/works/blob/main/Agarwal_niBuild_UVA_Brain_Symposium.pdf)**. 

For practical information please see the **[documentation](https://kunaalagarwal.github.io/niBuild-auxiliary/construction/)** and **[auxiliary directory](https://github.com/KunaalAgarwal/niBuild-auxiliary)**.

### Connecting tools on the canvas

Every node has a ring. Connected inputs stay labeled on the left and connected outputs on the right. Hover, focus, or tap a node to see its add-port controls. Choose **+ Output** to start a wire, then choose an input on another node. Press **T** over either side to search its ports. You can also start at an input or drag from a visible dot.

Each saved mapping has a visible strand. Follow a strand to highlight its endpoints, or click to pin the connection for editing. Select a strand to disconnect just that mapping. With a connection focused, use **Enter** to pin, **↑/↓** to select a strand, and **Delete** to disconnect it. **Escape** cancels wiring or releases an inspection.

### Author workflows from an agent

Open a workspace and choose **Pair agent** to connect Codex or Claude Code. The tab owns the workflow and downloads the finished RO-Crate. See [researcher setup and authoring API](docs/api-and-mcp.md), the [HTTP contract](docs/api-v1.openapi.yaml) and [relay development and deployment](relay/README.md).
