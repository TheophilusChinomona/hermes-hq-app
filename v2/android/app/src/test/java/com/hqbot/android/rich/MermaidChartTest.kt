package com.hqbot.android.rich

import org.junit.Assert.*
import org.junit.Test
import kotlin.math.ceil

class MermaidChartTest {
    private fun chart(definition: String) = checkNotNull(MermaidParser.parse(definition)) { definition.take(90) }
    private fun graph(definition: String) = chart(definition) as Chart.Graph
    private fun drawing(chart: Chart): VectorScene {
        val result = checkNotNull(ChartLayout(fixtureWidths).scene(chart)) { chart.kind }
        assertTrue(result.width.isFinite() && result.height.isFinite())
        assertTrue(result.width > 0 && result.height > 0)
        val scale = pngScale(result)
        assertTrue(ceil(result.width * scale) <= 4097 && ceil(result.height * scale) <= 4097)
        return result
    }

    @Test fun quotedLabelsEmojiAndCommentsKeepArrowsAndSemicolonsInTheirPlaces() {
        val source = "---\ntitle: Sample plan\nconfig:\n  theme: dark\n---\r\n" +
            "graph RL; A[\"🚀 Start; 50%% done\"] --> B[\"✓ x --> y\"] -->|🙂 yes| C{Go?};\r\n" +
            "C -. later .-> A %% comment\n%% a whole line"
        val graph = graph(source)
        assertEquals("Sample plan", graph.title)
        assertEquals(Direction.RL, graph.direction)
        assertEquals(listOf("🚀 Start; 50%% done", "✓ x --> y", "Go?"), graph.nodes.map { it.label })
        assertEquals(listOf("A>B", "B>C", "C>A"), graph.edges.map { "${it.from}>${it.to}" })
        assertEquals("🙂 yes", graph.edges[1].label)
        assertEquals(LineKind.Dashed, graph.edges.last().kind)
        assertTrue(graph.description().contains("🙂 yes"))
        drawing(graph)
    }

    @Test fun chainsFansMixedEdgesAndSubgraphLabelsAreRealGraphElements() {
        val diagram = graph("flowchart LR\nsubgraph line[Build pipeline]\n" +
            "A[Plan] --> B{Ready?}\nB -->|Yes| C([Ship])\nB -.->|No| D((Fix))\nD --> A\nend")
        assertEquals(listOf("Build pipeline"), diagram.groups)
        assertEquals(4, diagram.nodes.size)
        assertEquals(4, diagram.edges.size)
        assertEquals(listOf(NodeShape.Box, NodeShape.Diamond, NodeShape.Stadium, NodeShape.Circle), diagram.nodes.map { it.shape })
        val picture = drawing(diagram)
        val body = picture.ops.filterIsInstance<VectorOp.Group>().single().children
        assertTrue(body.filterIsInstance<VectorOp.Path>().any { it.dashed })
        assertTrue(body.filterIsInstance<VectorOp.Letters>().any { it.text == "Build pipeline" })
        val fan = graph("graph TD; A & B --> C & D; C --- D ==> E")
        assertEquals(listOf("A>C", "A>D", "B>C", "B>D", "C>D", "D>E"), fan.edges.map { "${it.from}>${it.to}" })
        assertEquals(Arrow.None, fan.edges[4].head)
        assertEquals(LineKind.Thick, fan.edges[5].kind)
        val self = graph("graph BT\nK -->|wait| K\nK --> M\nM --> K")
        assertEquals(3, self.edges.size)
        drawing(self)
    }

    @Test fun commonArrowSyntaxIsParsedWithoutRegularExpressions() {
        for (operation in listOf("-->", "--->", "----->", "<-->", "==>", "===>", "-.->", "-..->")) {
            val edge = graph("graph TD\nA${operation}B").edges.single()
            assertEquals(operation, "A", edge.from)
            assertEquals(operation, "B", edge.to)
            assertEquals(operation, Arrow.Point, edge.head)
        }
        for (operation in listOf("---", "-----", "===", "-.-")) {
            assertEquals(operation, Arrow.None, graph("graph TD\nA $operation B").edges.single().head)
        }
        for ((op, expected) in listOf("-->|yes|" to "yes", "---|maybe|" to "maybe", "==>|must|" to "must",
            "-- re-try it -->" to "re-try it", "-- \"go --> now\" -->" to "go --> now",
            "-- link ---" to "link", "== sure ==>" to "sure", "-. maybe .->" to "maybe")) {
            assertEquals(op, expected, graph("flowchart TD\nA $op B").edges.single().label)
        }
        assertEquals(Arrow.Circle, graph("graph TD\nA o--o B").edges.single().tail)
        assertEquals(Arrow.Cross, graph("graph TD\nA --x B").edges.single().head)
    }

    @Test fun shapesAndInertMarkupHaveReadableLabels() {
        val flow = graph("flowchart TD\nA(((Double))) --> B[[Sub]]\nC>Flag] --> D[/Slanted/]\n" +
            "E{{Hex}} --> F[(Store)]\nG([Pill]) --> H{Choice}\n" +
            "I[\"<b>Bold</b> &amp; fa:fa-user Label<br/>second line\"] --> J(\"`**Strong** words`\")\n" +
            "K[Say #quot;yes#quot;]:::loud --> L[A --> B is text]")
        assertEquals(12, flow.nodes.size)
        assertEquals(NodeShape.Cylinder, flow.nodes.first { it.id == "F" }.shape)
        assertEquals(NodeShape.Hexagon, flow.nodes.first { it.id == "E" }.shape)
        assertEquals("Bold & Label\nsecond line", flow.nodes.first { it.id == "I" }.label)
        assertEquals("Strong words", flow.nodes.first { it.id == "J" }.label)
        assertEquals("Say \"yes\"", flow.nodes.first { it.id == "K" }.label)
        assertEquals("A --> B is text", flow.nodes.last().label)
        drawing(flow)
    }

    @Test fun sequenceActorsAliasesActivationsBranchesNotesAndSelfMessages() {
        val sequence = chart("sequenceDiagram\nautonumber\nactor U as Reader\nparticipant B as Bot\n" +
            "U->>+B: Check this\nB-->>-U: Done: item 4\nB->>B: Update\nNote over U,B: Saved\n" +
            "loop again\nB-)U: Ping\nend\nalt ok\nU-xB: Stop\nelse\nU<<->>B: Both\nend") as Chart.Sequence
        assertEquals(listOf("Reader", "Bot"), sequence.actors.map { it.label })
        val messages = sequence.steps.filterIsInstance<SequenceStep.Message>()
        assertEquals(6, messages.size)
        assertEquals(LineKind.Dashed, messages[1].edge.kind)
        assertEquals("2. Done: item 4", messages[1].edge.label)
        assertEquals(messages[2].edge.from, messages[2].edge.to)
        assertEquals(Arrow.Point, messages.last().edge.tail)
        assertTrue(sequence.description().contains("Saved"))
        drawing(sequence)
    }

    @Test fun stateAliasesNotesStartAndEndAreDistinctAcrossCycles() {
        val state = graph("stateDiagram-v2\ndirection LR\n[*] --> Idle\nIdle --> Working: start\n" +
            "Working --> Idle: done\nWorking --> [*]\nstate \"Await review\" as Wait\nWorking --> Wait\n" +
            "note right of Idle\nA note --> with an arrow\nend note\nIdle: No work")
        assertTrue(state.state)
        assertEquals(5, state.nodes.size)
        assertEquals(5, state.edges.size)
        assertEquals(Direction.LR, state.direction)
        assertEquals("Await review", state.nodes.first { it.id == "Wait" }.label)
        assertEquals(1, state.nodes.count { it.shape == NodeShape.Start })
        assertEquals(1, state.nodes.count { it.shape == NodeShape.End })
        assertTrue(state.description().contains("No work"))
        drawing(state)
    }

    @Test fun pieAndXyValuesArePlottedAndAvailableToScreenReaders() {
        val pie = chart("pie showData title Snacks\n\"Seed & fruit\" : 4\n\"<Test>\" : 1") as Chart.Pie
        assertTrue(pie.showData)
        assertTrue(pie.description().contains("80 percent"))
        assertEquals("<Test>", pie.slices.last().label)
        val slices = drawing(pie).ops.filterIsInstance<VectorOp.Group>().single().children.filterIsInstance<VectorOp.Slice>()
        assertEquals(2, slices.size)
        assertEquals(360f, slices[0].sweep + slices[1].sweep, .001f)
        val xy = chart("xychart-beta\ntitle \"Deltas\"\nx-axis \"Batch\" [A, B, C]\ny-axis \"Units\" -5 --> 12\nbar [-3, 4, 8]\nline [2, 6, 10]") as Chart.Plot
        assertEquals(listOf("A", "B", "C"), xy.categories)
        assertEquals(-5.0, xy.min, 0.0)
        assertEquals(2, xy.series.size)
        assertTrue(xy.description().contains("A, -3"))
        drawing(xy)
    }

    @Test fun classAndEntityRecordsKeepFieldsMethodsAndCardinalities() {
        val classes = graph("classDiagram\ndirection LR\nAsset <|-- Sample\nclass Sample {\n+String title\n+show()\n}\n" +
            "Sample : +stop()\nSample \"1\" *-- \"many\" Frame : contains")
        assertEquals("Class diagram", classes.kind)
        assertEquals(Arrow.Inherits, classes.edges.first().tail)
        assertEquals(Arrow.Composes, classes.edges.last().tail)
        assertEquals(listOf("+String title", "+show()", "+stop()"), classes.nodes.first { it.id == "Sample" }.members)
        assertTrue(classes.description().contains("contains"))
        drawing(classes)
        val entities = graph("erDiagram\nPROJECT ||--o{ ITEM : holds\nPROJECT {\nstring name\nint id PK\n}\n" +
            "ITEM {\nint key PK\nint project FK\n}\nITEM }o..|| OWNER : assigned")
        assertEquals(Arrow.One, entities.edges.first().tail)
        assertEquals(Arrow.Many, entities.edges.first().head)
        assertEquals(LineKind.Dashed, entities.edges.last().kind)
        assertEquals(2, entities.nodes.first { it.id == "PROJECT" }.members.size)
        assertTrue(entities.description().contains("zero or more"))
        drawing(entities)
        assertNull(MermaidParser.parse("classDiagram\nclass Unfinished {\n+String field"))
        assertNull(MermaidParser.parse("erDiagram\nA ||--XX B : bad"))
    }

    @Test fun boundsAndMalformedInputRejectTheWholeDefinition() {
        val fan = (0..20).joinToString(" & ") { "A$it" } + " --> " + (0..19).joinToString(" & ") { "B$it" }
        for (source in listOf("", "flowchart TD", "graph\nA -->", "graph TD\nA[broken --> B",
            "graph TD\nA -->|open B", "graph TD\nsubgraph X\nA --> B", "graph TD\n$fan",
            "graph TD\n" + "A-->B\n".repeat(180), "graph TD\nA[" + "x".repeat(1_200) + "]",
            "graph LR\nA[<script>Run</script>]", "graph TD\nA-->B\nclick A href \"https://example.com\"",
            "flowchart LR\n%%{init: {}}%%\nA --> B", "graph TD; style A fill:#123; A --> B",
            "graph TD\nA[<img src=x>]", "graph TD\nA --> B\nlinkStyle 0 stroke:blue",
            "pie\n\"A\": 0", "pie\n\"A\" : 1e400", "pie\n\"B\" : -2", "pie\n\"A\":1\nbad",
            "pie\n" + (0..24).joinToString("\n") { "\"S$it\": 1" },
            "sequenceDiagram\n" + (0..16).joinToString("\n") { "participant P$it" },
            "sequenceDiagram\n" + "A->>B: ping\n".repeat(121),
            "xychart\nx-axis [A,B]\nbar [1,2,3]", "xychart\nline [NaN]",
            "gantt\ntitle Plan", "mindmap\nroot", "timeline\nToday")) {
            assertNull(source.take(70), MermaidParser.parse(source))
        }
    }

    @Test fun zoomAnchorsAtTheGestureAndClampsBothAxesWithoutInfiniteSizes() {
        val scene = VectorScene(800f, 400f, emptyList())
        val viewport = SceneViewport(400f, 300f, scene, 1f)
        val fit = viewport.bounds(Lens())
        assertEquals(0f, fit.left, .01f)
        assertEquals(50f, fit.top, .01f)
        assertEquals(1.25f, viewport.step(Lens(), true).zoom, .001f)
        val zoom = viewport.change(Lens(), factor = 2f, x = 120f, y = 135f)
        val enlarged = viewport.bounds(zoom)
        assertEquals((120f - fit.left) / fit.width, (120f - enlarged.left) / enlarged.width, .001f)
        assertEquals((135f - fit.top) / fit.height, (135f - enlarged.top) / enlarged.height, .001f)
        val edge = viewport.bounds(viewport.change(zoom, panX = 100_000f, panY = -100_000f))
        assertEquals(0f, edge.left, .01f)
        assertEquals(300f, edge.bottom, .01f)
        assertEquals(Lens(), viewport.toggle(zoom, 10f, 10f))
        assertEquals(Lens(), viewport.clamp(Lens(Float.NaN, 8f, 10f)))
        assertEquals(0f, viewport.change(Lens(), panX = 300f).dx, 0f)
        assertEquals(.5f, viewport.change(Lens(), factor = .01f).zoom, .001f)
    }
}
