import { GitHubConnectorDefinition } from "@/lib/connectors/github/definition";

export interface GitHubReadCapability {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly provider: "github";
  readonly operationType: "READ";
  readonly nativeReadInputSchema: Readonly<Record<string,{type:string;required:boolean;description:string}>>;
}

// Runtime hints for the already implemented GitHubCapabilityInput READ union.
// No account, credential, permission or connection selector belongs in input.
const string=(required=false)=>({type:'string',required,description:'Explicit request or verified repository context; never invent an identifier.'});
const integer=(required=false)=>({type:'integer',required,description:'Explicit issue/pull number or bounded pagination value.'});
const repository={owner:string(true),repo:string(true)};
const page={page:integer(),perPage:integer()};
const readInputs:Record<string,GitHubReadCapability['nativeReadInputSchema']>={
  'github.repository.list':{...page,affiliation:string(),visibility:string()},
  'github.repository.read':repository,
  'github.branch.list':{...repository,...page},
  'github.file.read':{...repository,path:string(true),ref:string()},
  'github.commit.list':{...repository,...page,sha:string(),path:string()},
  'github.issue.list':{...repository,...page,state:string()},
  'github.issue.read':{...repository,issueNumber:integer(true)},
  'github.pull_request.list':{...repository,...page,state:string()},
  'github.pull_request.read':{...repository,pullNumber:integer(true)},
  'github.checks.read':{...repository,...page,ref:string(true)},
};

/** The GitHub connector remains the source of truth for the registered READ surface. */
export const GitHubReadCapabilityDefinitions: GitHubReadCapability[] =
  GitHubConnectorDefinition.capabilities
    .filter((capability) => capability.operationType === "READ")
    .map((capability) => ({
      id: capability.id,
      name: capability.id,
      description: capability.description,
      provider: "github",
      operationType: "READ",
      nativeReadInputSchema: readInputs[capability.id],
    }));
