// Generated from contracts/stages.json by scripts/build-workflows.mjs. Do not edit: run that script to regenerate.
export default {
  "v": 1,
  "defaultTaskType": "config_change",
  "maxAgents": 1000,
  "stageMaxAgents": {
    "code-tdd": 600,
    "pr-draft": 40
  },
  "migratedTypes": [
    "config_change",
    "bug_fix",
    "new_feature",
    "refactoring",
    "spike"
  ],
  "newPathAgents": [
    "apply-config-change",
    "course-checker",
    "lens",
    "refuter",
    "runner"
  ],
  "gateClasses": {
    "continue": {
      "auto": "passes when evidence is complete and no stop condition applies"
    },
    "conditional": {
      "auto": "passes only when the classifier reports certain"
    },
    "decide": {
      "auto": "always asks the human"
    }
  },
  "taskTypes": {
    "config_change": {
      "nodes": [
        {
          "name": "intake",
          "gate": "G:type",
          "evidence": [
            "artifact:classify-task"
          ]
        },
        {
          "name": "code-config",
          "gate": null,
          "evidence": [
            "artifact:apply-config-change",
            "checkpoint:config"
          ]
        },
        {
          "name": "code-safety-net",
          "gate": "G:task-end",
          "evidence": [
            "artifact:update-documentation",
            "checkpoint:docs",
            "tests:full"
          ]
        }
      ],
      "gates": {
        "G:type": {
          "class": "conditional"
        },
        "G:task-end": {
          "class": "continue"
        }
      }
    },
    "bug_fix": {
      "nodes": [
        {
          "name": "intake",
          "gate": "G:type",
          "evidence": [
            "artifact:classify-task"
          ]
        },
        {
          "name": "code-scenarios",
          "gate": "G:scenarios",
          "evidence": [
            "artifact:enumerate-scenarios-and-test-cases"
          ]
        },
        {
          "name": "code-tdd",
          "gate": null,
          "evidence": [
            "artifact:create-test-placeholders",
            "checkpoint:placeholders",
            "tests:cycle",
            "artifact:verify-test-coverage"
          ]
        },
        {
          "name": "code-safety-net",
          "gate": "G:task-end",
          "evidence": [
            "artifact:update-documentation",
            "checkpoint:docs",
            "tests:full"
          ]
        }
      ],
      "gates": {
        "G:type": {
          "class": "conditional"
        },
        "G:scenarios": {
          "class": "continue"
        },
        "G:task-end": {
          "class": "continue"
        }
      }
    },
    "new_feature": {
      "nodes": [
        {
          "name": "intake",
          "gate": "G:type",
          "evidence": [
            "artifact:classify-task"
          ]
        },
        {
          "name": "code-scenarios",
          "gate": "G:scenarios",
          "evidence": [
            "artifact:enumerate-scenarios-and-test-cases"
          ]
        },
        {
          "name": "code-tdd",
          "gate": null,
          "evidence": [
            "artifact:create-test-placeholders",
            "checkpoint:placeholders",
            "tests:cycle",
            "artifact:verify-test-coverage"
          ]
        },
        {
          "name": "code-safety-net",
          "gate": "G:task-end",
          "evidence": [
            "artifact:update-documentation",
            "checkpoint:docs",
            "tests:full"
          ]
        }
      ],
      "gates": {
        "G:type": {
          "class": "conditional"
        },
        "G:scenarios": {
          "class": "continue"
        },
        "G:task-end": {
          "class": "continue"
        }
      }
    },
    "refactoring": {
      "nodes": [
        {
          "name": "intake",
          "gate": "G:type",
          "evidence": [
            "artifact:classify-task"
          ]
        },
        {
          "name": "code-refactor-scope",
          "gate": "G:scope",
          "evidence": [
            "tests:full",
            "artifact:scope-refactoring"
          ]
        },
        {
          "name": "code-refactor-apply",
          "gate": null,
          "evidence": [
            "checkpoint:refactor-step"
          ]
        },
        {
          "name": "code-safety-net",
          "gate": "G:task-end",
          "evidence": [
            "artifact:update-documentation",
            "checkpoint:docs",
            "tests:full"
          ]
        }
      ],
      "gates": {
        "G:type": {
          "class": "conditional"
        },
        "G:scope": {
          "class": "continue"
        },
        "G:task-end": {
          "class": "continue"
        }
      }
    },
    "conflict_mend": {
      "nodes": [
        {
          "name": "mend-safety-net",
          "gate": "G:task-end",
          "evidence": [
            "tests:full"
          ]
        }
      ],
      "gates": {
        "G:task-end": {
          "class": "continue"
        }
      }
    },
    "code_mend": {
      "nodes": [
        {
          "name": "code-safety-net",
          "gate": "G:task-end",
          "evidence": [
            "artifact:update-documentation",
            "checkpoint:docs",
            "tests:full"
          ]
        }
      ],
      "gates": {
        "G:task-end": {
          "class": "continue"
        }
      }
    },
    "publish": {
      "nodes": [
        {
          "name": "pr-draft",
          "gate": "G:publish",
          "evidence": [
            "artifact:draft-pull-request"
          ]
        }
      ],
      "gates": {
        "G:publish": {
          "class": "continue"
        }
      }
    },
    "refresh": {
      "nodes": [
        {
          "name": "pr-draft",
          "gate": "G:publish",
          "evidence": [
            "artifact:draft-pull-request"
          ]
        }
      ],
      "gates": {
        "G:publish": {
          "class": "continue"
        }
      }
    },
    "plan": {
      "nodes": [
        {
          "name": "plan-architecture",
          "gate": null,
          "evidence": [
            "artifact:plan-architecture"
          ]
        },
        {
          "name": "decompose-tracer-bullets",
          "gate": null,
          "evidence": [
            "artifact:decompose-tracer-bullets"
          ]
        },
        {
          "name": "sequence-tasks",
          "gate": null,
          "evidence": [
            "artifact:sequence-tasks"
          ]
        },
        {
          "name": "plan-check",
          "gate": null,
          "evidence": [
            "artifact:plan-check"
          ]
        },
        {
          "name": "plan-done",
          "gate": "G:plan-done",
          "evidence": [
            "artifact:plan-check"
          ]
        }
      ],
      "gates": {
        "G:plan-done": {
          "class": "continue"
        }
      }
    },
    "spike": {
      "nodes": [
        {
          "name": "intake",
          "gate": "G:type",
          "evidence": [
            "artifact:classify-task"
          ]
        },
        {
          "name": "code-spike-unit",
          "gate": "G:unit",
          "repeat": true,
          "evidence": [
            "artifact:explore-spike-unit",
            "checkpoint:spike-unit"
          ]
        },
        {
          "name": "code-spike-document",
          "gate": "G:task-end",
          "evidence": [
            "artifact:document-spike",
            "checkpoint:spike-doc"
          ]
        }
      ],
      "gates": {
        "G:type": {
          "class": "conditional"
        },
        "G:unit": {
          "class": "continue"
        },
        "G:task-end": {
          "class": "continue"
        }
      }
    }
  }
}
