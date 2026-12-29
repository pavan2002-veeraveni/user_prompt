import argparse
import json
from app.core.tasks import SUPPORTED_TASKS, run_task
from app.db.database import init_db, save_run

def main() -> None:
    parser = argparse.ArgumentParser(description="Topic 6 User Prompts Assessment CLI")
    parser.add_argument("task", choices=list(SUPPORTED_TASKS))
    parser.add_argument("--payload", default="{}", help="JSON string payload for the task")
    args = parser.parse_args()

    init_db()
    payload = json.loads(args.payload)
    output = run_task(args.task, payload, save_trace=True)
    save_run(output)
    print(json.dumps(output, indent=2))

if __name__ == "__main__":
    main()
