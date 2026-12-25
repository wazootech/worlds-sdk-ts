/**
 * SHAPES_GRAPH is the named graph that holds a world's SHACL shapes. Versions
 * before 0.16.13 don't read it: they know only the older {@link SHAPES_GRAPHS}.
 */
export const SHAPES_GRAPH = "https://schema.wazoo.dev/ShapesGraph";

/**
 * SHAPES_GRAPHS are the two addresses of the shapes graph, the older one first. A
 * world's shapes are the quads at both of them together. Write to {@link SHAPES_GRAPH}.
 */
export const SHAPES_GRAPHS: readonly string[] = [
  "https://wazoo.dev/ns/worlds#shapes",
  SHAPES_GRAPH,
];

/** SH is the namespace of SHACL. */
export const SH = "http://www.w3.org/ns/shacl#";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";

export const RDF_TYPE = `${RDF}type`;
export const RDF_FIRST = `${RDF}first`;
export const RDF_REST = `${RDF}rest`;
export const RDF_NIL = `${RDF}nil`;
export const RDFS_CLASS = `${RDFS}Class`;
export const RDFS_SUBCLASS_OF = `${RDFS}subClassOf`;
export const OWL_IMPORTS = "http://www.w3.org/2002/07/owl#imports";

/** SHAPE_LINKS are the parameters whose value is another shape. */
export const SHAPE_LINKS = ["property", "node", "not", "qualifiedValueShape"];

/** SHAPE_LISTS are the parameters whose value is a list of other shapes. */
export const SHAPE_LISTS = ["and", "or", "xone"];

/** COMPARED_PROPERTIES are the parameters that read another property of the focus node. */
export const COMPARED_PROPERTIES = [
  "equals",
  "disjoint",
  "lessThan",
  "lessThanOrEquals",
];
